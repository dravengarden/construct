using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;

namespace Construct.Avalonia;

/// <summary>
/// AOT/trim-safe JavaScript interop bridge called by Construct's <c>frame-bootstrap.js</c>.
/// </summary>
[SupportedOSPlatform("browser")]
public static partial class ConstructBridgeExports
{
    [JSImport("reportError", "construct-bridge")]
    internal static partial void JsReportError(string tag, string message);

    [JSExport]
    public static void InstallErrorReporter() =>
        ConstructBrowserApp.SetErrorReporter(JsReportError);

    [JSExport]
    public static Task MountCurrentSceneAsync(int deadlineMs) =>
        ConstructBrowserApp.MountCurrentSceneAsync(deadlineMs);

    [JSExport]
    public static Task AwaitIdleAsync(int deadlineMs) =>
        ConstructBrowserApp.AwaitIdleAsync(deadlineMs);

    [JSExport]
    public static Task DisposeFrameAsync(int deadlineMs) =>
        ConstructBrowserApp.DisposeFrameAsync(deadlineMs);

    [JSExport]
    public static Task DisposeDocumentAsync(int deadlineMs) =>
        ConstructBrowserApp.DisposeDocumentAsync(deadlineMs);

    [JSExport]
    public static void CancelGeneration() =>
        ConstructBrowserApp.CancelGeneration();
}
