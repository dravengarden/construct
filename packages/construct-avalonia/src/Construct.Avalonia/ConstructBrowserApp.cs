using System.Diagnostics.CodeAnalysis;
using System.Runtime.Versioning;
using System.Text.Json;
using Avalonia;
using Avalonia.Browser;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Styling;
using Avalonia.Threading;
using Avalonia.VisualTree;

namespace Construct.Avalonia;

/// <summary>
/// Boot payload supplied by Construct's <c>frame-bootstrap.js</c> via <c>args[0]</c>.
/// </summary>
public sealed record ConstructBootOptions(
    string CanvasId,
    string SceneId,
    string Theme,
    string Locale,
    string TimeZone,
    long Epoch,
    int Seed,
    int Width,
    int Height,
    string Mode,
    string FrameworkBaseUrl);

/// <summary>
/// Host runtime bridging Avalonia single-view browser lifecycle to Construct Bridge Protocol v2.
/// </summary>
public static class ConstructBrowserApp
{
    private static readonly object Gate = new();
    private static IConstructSceneRegistry? _generatedRegistry;
    private static IConstructSceneRegistry? _activeRegistry;
    private static ConstructBootOptions? _boot;
    private static Action<string, string>? _errorReporter;
    private static CancellationTokenSource? _generationCts;
    private static ConstructSceneContext? _activeContext;
    private static ConstructSceneView? _activeScene;
    private static Task? _inFlightMount;
    private static Task? _disposeTask;
    private static bool _documentDisposed;
    private static bool _handlersAttached;

    /// <summary>
    /// Called by the source-generated <c>[ModuleInitializer]</c> so Scene dispatch requires zero reflection.
    /// </summary>
    public static void RegisterGeneratedRegistry(IConstructSceneRegistry registry)
    {
        ArgumentNullException.ThrowIfNull(registry);
        lock (Gate)
        {
            _generatedRegistry = registry;
        }
    }

    public static void SetErrorReporter(Action<string, string>? reporter)
    {
        lock (Gate)
        {
            _errorReporter = reporter;
        }
    }

    /// <summary>
    /// Initializes Avalonia in the browser iframe using the boot options in <paramref name="args"/>
    /// and prepares the single-view lifetime for Construct Bridge v2 scene mounting.
    /// </summary>
    [SupportedOSPlatform("browser")]
    public static async Task RunAsync<TApp>(
        string[] args,
        Func<AppBuilder, AppBuilder>? configure = null,
        IConstructSceneRegistry? registry = null)
        where TApp : Application, new()
    {
        var boot = ParseBootOptions(args);
        lock (Gate)
        {
            _boot = boot;
            _activeRegistry = registry ?? _generatedRegistry;
        }

        AttachGlobalExceptionHandlers();

        var isCapture = string.Equals(boot.Mode, "capture", StringComparison.Ordinal);
        var platformOptions = new BrowserPlatformOptions
        {
            RegisterAvaloniaServiceWorker = false,
            RenderingMode = isCapture
                ? [BrowserRenderingMode.Software2D]
                : [BrowserRenderingMode.WebGL2, BrowserRenderingMode.Software2D],
            FrameworkAssetPathResolver = fileName => ResolveFrameworkAsset(boot.FrameworkBaseUrl, fileName),
        };

        var builder = AppBuilder.Configure<TApp>();
        if (configure is not null)
        {
            builder = configure(builder);
        }

        await builder.StartBrowserAppAsync("out", platformOptions).ConfigureAwait(true);

        if (Application.Current is { } app)
        {
            app.RequestedThemeVariant = string.Equals(boot.Theme, "dark", StringComparison.Ordinal)
                ? ThemeVariant.Dark
                : ThemeVariant.Light;
        }
    }

    /// <summary>
    /// Cancels any active mount/readiness work immediately. Safe to call at any phase.
    /// </summary>
    public static void CancelGeneration()
    {
        CancellationTokenSource? cts;
        lock (Gate)
        {
            cts = _generationCts;
        }

        try
        {
            cts?.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }
    }

    /// <summary>
    /// Mounts the registered Scene on <see cref="ISingleViewApplicationLifetime.MainView"/> and
    /// waits until finite setup tasks, visual tree attachment, UI dispatcher, and two consecutive
    /// render frames have settled.
    /// </summary>
    public static Task MountCurrentSceneAsync(int deadlineMs)
    {
        CancellationTokenSource cts;
        ConstructBootOptions boot;
        IConstructSceneRegistry registry;

        lock (Gate)
        {
            if (_documentDisposed)
            {
                throw new OperationCanceledException("Document already disposed");
            }

            boot = _boot ?? throw new InvalidOperationException("ConstructBrowserApp.RunAsync has not completed");
            registry = _activeRegistry ?? throw new InvalidOperationException("No Construct scene registry registered");
            _generationCts?.Cancel();
            _generationCts?.Dispose();
            // Keep _generationCts un-timed so staying in Focus past deadlineMs does not cancel
            // the live Scene's ConstructSceneContext.CancellationToken or later AwaitIdleAsync calls.
            cts = new CancellationTokenSource();
            _generationCts = cts;
        }

        var task = MountCoreAsync(boot, registry, cts.Token, deadlineMs);
        lock (Gate)
        {
            _inFlightMount = task;
        }
        return task;
    }

    /// <summary>
    /// Verifies that all tracked finite setup tasks and render frames have settled within <paramref name="deadlineMs"/>.
    /// </summary>
    public static async Task AwaitIdleAsync(int deadlineMs)
    {
        ConstructSceneContext? context;
        ConstructSceneView? scene;
        CancellationToken generationToken;

        lock (Gate)
        {
            if (_documentDisposed)
            {
                throw new OperationCanceledException("Document already disposed");
            }

            context = _activeContext;
            scene = _activeScene;
            generationToken = _generationCts?.Token ?? CancellationToken.None;
        }

        if (context is null || scene is null)
        {
            throw new InvalidOperationException("No active Avalonia scene mounted");
        }

        using var linked = CancellationTokenSource.CreateLinkedTokenSource(generationToken);
        if (deadlineMs > 0)
        {
            linked.CancelAfter(deadlineMs);
        }

        await WaitForSceneSettlementAsync(scene, context, linked.Token).ConfigureAwait(true);
    }

    /// <summary>
    /// Disposes the current Frame's mounted scene and detaches <see cref="ISingleViewApplicationLifetime.MainView"/>.
    /// </summary>
    public static Task DisposeFrameAsync(int deadlineMs) => DisposeInternalAsync(closeDocument: false, deadlineMs);

    /// <summary>
    /// Idempotently cancels any in-flight mount/boot work, awaits bounded cleanup, and disposes document state.
    /// </summary>
    public static Task DisposeDocumentAsync(int deadlineMs)
    {
        lock (Gate)
        {
            _documentDisposed = true;
            _disposeTask ??= DisposeInternalAsync(closeDocument: true, deadlineMs);
            return _disposeTask;
        }
    }

    private static async Task MountCoreAsync(
        ConstructBootOptions boot,
        IConstructSceneRegistry registry,
        CancellationToken generationCt,
        int deadlineMs)
    {
        using var mountTimeoutCts = CancellationTokenSource.CreateLinkedTokenSource(generationCt);
        if (deadlineMs > 0)
        {
            mountTimeoutCts.CancelAfter(deadlineMs);
        }
        var ct = mountTimeoutCts.Token;
        ct.ThrowIfCancellationRequested();

        var lifetime = Application.Current?.ApplicationLifetime as ISingleViewApplicationLifetime
            ?? throw new InvalidOperationException("ISingleViewApplicationLifetime is not available");

        var now = DateTimeOffset.FromUnixTimeMilliseconds(boot.Epoch);
        var seed = boot.Seed != 0 ? boot.Seed : ConstructSceneContext.ComputeSeed(boot.CanvasId, boot.SceneId);
        var context = new ConstructSceneContext(
            boot.CanvasId,
            boot.SceneId,
            now,
            boot.Locale,
            boot.TimeZone,
            seed,
            boot.Width,
            boot.Height,
            string.Equals(boot.Mode, "capture", StringComparison.Ordinal),
            generationCt);

        ConstructSceneView? created = null;
        await Dispatcher.UIThread.InvokeAsync(() =>
        {
            ct.ThrowIfCancellationRequested();
            if (Application.Current is { } app)
            {
                app.RequestedThemeVariant = string.Equals(boot.Theme, "dark", StringComparison.Ordinal)
                    ? ThemeVariant.Dark
                    : ThemeVariant.Light;
            }

            created = registry.Create(boot.SceneId, context)
                ?? throw new InvalidOperationException($"Unknown Construct Avalonia scene '{boot.SceneId}'");

            if (created.View is Window)
            {
                throw new InvalidOperationException("Construct Avalonia scenes cannot return a Window");
            }

            lock (Gate)
            {
                if (_documentDisposed || ct.IsCancellationRequested)
                {
                    throw new OperationCanceledException("Disposed before mount");
                }
                _activeContext = context;
                _activeScene = created;
            }

            lifetime.MainView = created.View;
        }).GetTask().WaitAsync(ct).ConfigureAwait(true);

        if (created is null)
        {
            throw new InvalidOperationException($"Scene '{boot.SceneId}' returned null");
        }

        if (created.ReadyAsync is not null)
        {
            await created.ReadyAsync(ct).WaitAsync(ct).ConfigureAwait(true);
        }

        await WaitForSceneSettlementAsync(created, context, ct).ConfigureAwait(true);
    }

    private static async Task WaitForSceneSettlementAsync(
        ConstructSceneView scene,
        ConstructSceneContext context,
        CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();

        await context.AwaitTrackedTasksAsync(ct).ConfigureAwait(true);

        // Wait for visual-tree attachment and non-zero measured bounds.
        await WaitForAttachedBoundsAsync(scene.View, ct).ConfigureAwait(true);

        // Drain UI dispatcher + two consecutive quiescent render frames with no
        // newly tracked tasks or pending layout invalidation.
        var quiescentFrames = 0;
        while (quiescentFrames < 2)
        {
            ct.ThrowIfCancellationRequested();
            await context.AwaitTrackedTasksAsync(ct).ConfigureAwait(true);
            await Dispatcher.UIThread.InvokeAsync(() => { }, DispatcherPriority.Background).GetTask().WaitAsync(ct).ConfigureAwait(true);
            await WaitSingleAnimationFrameAsync(scene.View, ct).ConfigureAwait(true);

            var settled = await Dispatcher.UIThread.InvokeAsync(() =>
            {
                if (!scene.View.IsAttachedToVisualTree())
                {
                    return false;
                }
                var bounds = scene.View.Bounds;
                return bounds.Width > 0 && bounds.Height > 0 && scene.View.IsMeasureValid && scene.View.IsArrangeValid;
            }, DispatcherPriority.Render).GetTask().WaitAsync(ct).ConfigureAwait(true);

            quiescentFrames = settled ? quiescentFrames + 1 : 0;
        }
    }

    private static async Task WaitForAttachedBoundsAsync(Control view, CancellationToken ct)
    {
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            var ready = await Dispatcher.UIThread.InvokeAsync(() =>
            {
                if (!view.IsAttachedToVisualTree())
                {
                    return false;
                }
                var bounds = view.Bounds;
                return bounds.Width > 0 && bounds.Height > 0;
            }, DispatcherPriority.Loaded).GetTask().WaitAsync(ct).ConfigureAwait(true);

            if (ready)
            {
                return;
            }

            await Task.Delay(16, ct).ConfigureAwait(true);
        }
    }

    private static Task WaitSingleAnimationFrameAsync(Control view, CancellationToken ct)
    {
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var reg = ct.Register(() => tcs.TrySetCanceled(ct));

        Dispatcher.UIThread.Post(() =>
        {
            if (ct.IsCancellationRequested)
            {
                tcs.TrySetCanceled(ct);
                return;
            }

            var topLevel = TopLevel.GetTopLevel(view);
            if (topLevel is not null)
            {
                topLevel.RequestAnimationFrame(_ => tcs.TrySetResult());
            }
            else
            {
                Dispatcher.UIThread.Post(() => tcs.TrySetResult(), DispatcherPriority.Render);
            }
        }, DispatcherPriority.Render);

        return tcs.Task.ContinueWith(
            t =>
            {
                reg.Dispose();
                t.GetAwaiter().GetResult();
            },
            CancellationToken.None,
            TaskContinuationOptions.ExecuteSynchronously,
            TaskScheduler.Default);
    }

    private static async Task DisposeInternalAsync(bool closeDocument, int deadlineMs)
    {
        CancellationTokenSource? cts;
        Task? inFlight;
        ConstructSceneView? scene;

        lock (Gate)
        {
            cts = _generationCts;
            _generationCts = null;
            inFlight = _inFlightMount;
            _inFlightMount = null;
            scene = _activeScene;
            _activeScene = null;
            _activeContext = null;
        }

        try
        {
            cts?.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }

        using var cleanupTimeout = new CancellationTokenSource(deadlineMs > 0 ? deadlineMs : 5000);
        if (inFlight is not null)
        {
            try
            {
                await inFlight.WaitAsync(cleanupTimeout.Token).ConfigureAwait(true);
            }
            catch (OperationCanceledException)
            {
                // Expected cancellation of an interrupted mount.
            }
            catch (TimeoutException)
            {
                throw;
            }
            catch
            {
                // Failing mount was already reported; continue cleanup.
            }
        }

        object? dataContext = null;
        if (Application.Current?.ApplicationLifetime is ISingleViewApplicationLifetime lifetime)
        {
            await Dispatcher.UIThread.InvokeAsync(() =>
            {
                dataContext = scene?.View.DataContext ?? lifetime.MainView?.DataContext;
                lifetime.MainView = null;
            }).GetTask().WaitAsync(cleanupTimeout.Token).ConfigureAwait(true);
        }
        else
        {
            dataContext = scene?.View.DataContext;
        }

        Exception? cleanupError = null;
        try
        {
            scene?.Cleanup?.Invoke();
        }
        catch (Exception ex)
        {
            cleanupError = ex;
        }

        try
        {
            if (dataContext is IAsyncDisposable asyncDisposable)
            {
                await asyncDisposable.DisposeAsync().AsTask().WaitAsync(cleanupTimeout.Token).ConfigureAwait(true);
            }
            else if (dataContext is IDisposable disposable)
            {
                disposable.Dispose();
            }
        }
        catch (Exception ex)
        {
            cleanupError ??= ex;
        }
        finally
        {
            cts?.Dispose();
            if (closeDocument)
            {
                lock (Gate)
                {
                    _errorReporter = null;
                }
            }
        }

        if (cleanupError is not null)
        {
            throw cleanupError;
        }
    }

    private static void AttachGlobalExceptionHandlers()
    {
        lock (Gate)
        {
            if (_handlersAttached)
            {
                return;
            }
            _handlersAttached = true;
        }

        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
        {
            var message = e.ExceptionObject is Exception ex ? FormatException(ex) : e.ExceptionObject?.ToString() ?? "Unhandled exception";
            ReportError("UnhandledException", message);
        };

        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            ReportError("UnobservedTaskException", FormatException(e.Exception));
            e.SetObserved();
        };

        Dispatcher.UIThread.UnhandledException += (_, e) =>
        {
            ReportError("DispatcherUnhandledException", FormatException(e.Exception));
            e.Handled = true;
        };
    }

    private static void ReportError(string tag, string message)
    {
        Action<string, string>? reporter;
        lock (Gate)
        {
            if (_documentDisposed)
            {
                return;
            }
            reporter = _errorReporter;
        }

        try
        {
            reporter?.Invoke(tag, message.Length > 4096 ? message[..4096] : message);
        }
        catch
        {
        }
    }

    private static string FormatException(Exception ex)
    {
        var text = $"{ex.GetType().Name}: {ex.Message}";
        return text.Length > 4096 ? text[..4096] : text;
    }

    internal static string ResolveFrameworkAsset(string frameworkBaseUrl, string fileName)
    {
        var baseUrl = frameworkBaseUrl.TrimEnd('/');
        var clean = fileName.TrimStart('.', '/');
        if (clean.StartsWith("_framework/", StringComparison.Ordinal))
        {
            clean = clean["_framework/".Length..];
        }
        return $"{baseUrl}/{clean}";
    }

    [UnconditionalSuppressMessage("Trimming", "IL2026", Justification = "Manual JsonDocument parsing avoids reflection serialization.")]
    public static ConstructBootOptions ParseBootOptions(string[] args)
    {
        if (args.Length == 0 || string.IsNullOrWhiteSpace(args[0]))
        {
            throw new InvalidOperationException("Expected Construct boot JSON payload in args[0]");
        }

        using var doc = JsonDocument.Parse(args[0]);
        var root = doc.RootElement;

        static string ReqString(JsonElement el, string name) =>
            el.TryGetProperty(name, out var prop) && prop.ValueKind == JsonValueKind.String
                ? prop.GetString() ?? throw new InvalidOperationException($"Missing string property '{name}'")
                : throw new InvalidOperationException($"Missing string property '{name}'");

        static int ReqInt(JsonElement el, string name) =>
            el.TryGetProperty(name, out var prop) && prop.TryGetInt32(out var v)
                ? v
                : throw new InvalidOperationException($"Missing integer property '{name}'");

        static long ReqLong(JsonElement el, string name) =>
            el.TryGetProperty(name, out var prop) && prop.TryGetInt64(out var v)
                ? v
                : throw new InvalidOperationException($"Missing long property '{name}'");

        return new ConstructBootOptions(
            CanvasId: ReqString(root, "canvasId"),
            SceneId: ReqString(root, "sceneId"),
            Theme: ReqString(root, "theme"),
            Locale: ReqString(root, "locale"),
            TimeZone: ReqString(root, "timeZone"),
            Epoch: ReqLong(root, "epoch"),
            Seed: ReqInt(root, "seed"),
            Width: ReqInt(root, "width"),
            Height: ReqInt(root, "height"),
            Mode: ReqString(root, "mode"),
            FrameworkBaseUrl: ReqString(root, "frameworkBaseUrl"));
    }
}
