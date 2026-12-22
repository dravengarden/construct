using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Avalonia.Controls;

namespace Construct.Avalonia;

/// <summary>
/// Fixed <see cref="TimeProvider"/> pinned to the deterministic Construct boot epoch.
/// </summary>
internal sealed class FixedConstructTimeProvider(DateTimeOffset now) : TimeProvider
{
    public override DateTimeOffset GetUtcNow() => now.ToUniversalTime();
}

/// <summary>
/// Deterministic environment passed to every Avalonia Scene factory.
/// </summary>
public sealed class ConstructSceneContext
{
    private readonly ConcurrentQueue<Task> _tracked = new();

    public ConstructSceneContext(
        string canvasId,
        string sceneId,
        DateTimeOffset now,
        string locale,
        string timeZone,
        int seed,
        int width,
        int height,
        bool isCapture,
        CancellationToken cancellationToken)
    {
        CanvasId = canvasId;
        SceneId = sceneId;
        Now = now;
        Locale = locale;
        TimeZone = timeZone;
        Seed = seed;
        Width = width;
        Height = height;
        IsCapture = isCapture;
        CancellationToken = cancellationToken;
        TimeProvider = new FixedConstructTimeProvider(now);
    }

    public string CanvasId { get; }
    public string SceneId { get; }
    public DateTimeOffset Now { get; }
    public string Locale { get; }
    public string TimeZone { get; }
    public int Seed { get; }
    public int Width { get; }
    public int Height { get; }
    public bool IsCapture { get; }
    public CancellationToken CancellationToken { get; }
    public TimeProvider TimeProvider { get; }

    /// <summary>
    /// Creates a deterministic <see cref="Random"/> instance seeded from <see cref="Seed"/>.
    /// </summary>
    public Random CreateRandom() => new(Seed);

    /// <summary>
    /// Registers a finite asynchronous setup task that Construct awaits before emitting <c>ready</c>
    /// and during capture <c>awaitIdle</c>.
    /// </summary>
    public void Track(Task task)
    {
        ArgumentNullException.ThrowIfNull(task);
        _tracked.Enqueue(task);
    }

    /// <summary>
    /// Computes the canonical deterministic seed for <c>[canvasId, sceneId]</c>.
    /// </summary>
    public static int ComputeSeed(string canvasId, string sceneId)
    {
        var payload = Encoding.UTF8.GetBytes($"{canvasId}\0{sceneId}");
        var digest = SHA256.HashData(payload);
        return BitConverter.ToInt32(digest, 0);
    }

    public async Task AwaitTrackedTasksAsync(CancellationToken cancellationToken)
    {
        while (_tracked.TryPeek(out var task))
        {
            await task.WaitAsync(cancellationToken).ConfigureAwait(true);
            _tracked.TryDequeue(out _);
        }
    }
}

/// <summary>
/// Rich Scene return value providing optional async readiness barrier and explicit cleanup.
/// </summary>
public sealed class ConstructSceneView
{
    public required Control View { get; init; }
    public Action? Cleanup { get; init; }
    public Func<CancellationToken, Task>? ReadyAsync { get; init; }

    public static ConstructSceneView FromControl(Control control)
    {
        ArgumentNullException.ThrowIfNull(control);
        return new ConstructSceneView { View = control };
    }

    public static implicit operator ConstructSceneView(Control control) => FromControl(control);
}

/// <summary>
/// AOT/trim-safe static Scene dispatch registry emitted by <c>Construct.Avalonia.Analyzers</c>.
/// </summary>
public interface IConstructSceneRegistry
{
    ConstructSceneView? Create(string sceneId, ConstructSceneContext context);
    IReadOnlyList<string> SceneIds { get; }
}
