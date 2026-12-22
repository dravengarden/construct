using Microsoft.CodeAnalysis;

namespace Construct.Avalonia.Analyzers;

internal static class DiagnosticDescriptors
{
    private const string Category = "Construct.Avalonia";

    public static readonly DiagnosticDescriptor NonLiteralArgument = new(
        id: "CONSTRUCT001",
        title: "Construct attribute arguments must be static literals or direct enum members",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor InvalidSceneId = new(
        id: "CONSTRUCT002",
        title: "Invalid Construct scene id",
        messageFormat: "Scene id '{0}' must match kebab-case ^[a-z0-9][a-z0-9-]{{0,63}}$",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor InvalidCanvasContainer = new(
        id: "CONSTRUCT003",
        title: "Invalid Construct Canvas or Scene container",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor MultipleCanvasTypes = new(
        id: "CONSTRUCT004",
        title: "Multiple [ConstructCanvas] declarations in one file",
        messageFormat: "File '{0}' declares multiple [ConstructCanvas] classes; declare at most one per *.canvas.cs file",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor DuplicateIdentity = new(
        id: "CONSTRUCT005",
        title: "Duplicate Construct scene id or expanded frame title",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor WindowInScene = new(
        id: "CONSTRUCT006",
        title: "Construct Scenes must not return or instantiate Avalonia.Controls.Window",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor InvalidDevice = new(
        id: "CONSTRUCT007",
        title: "Unsupported Construct Avalonia device id",
        messageFormat: "Device '{0}' is not a supported desktop catalogue device (expected one of: desktop-1280, desktop-1470, desktop-1512, desktop-1728, desktop-1920, desktop-2560)",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor InvalidSceneOptions = new(
        id: "CONSTRUCT008",
        title: "Invalid Construct scene options",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor InvalidSceneSignature = new(
        id: "CONSTRUCT009",
        title: "Invalid Construct scene method signature",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor CanvasLimitOrStructure = new(
        id: "CONSTRUCT010",
        title: "Invalid Construct Canvas file or frame limit exceeded",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor UncompiledXamlBinding = new(
        id: "CONSTRUCT011",
        title: "XAML must use compiled bindings",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor AmbientNondeterminism = new(
        id: "CONSTRUCT012",
        title: "Avoid ambient clock or randomness in *.canvas.cs",
        messageFormat: "Do not use '{0}' inside *.canvas.cs; use ConstructSceneContext (ctx.Now, ctx.TimeProvider, ctx.CreateRandom()) instead",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);

    public static readonly DiagnosticDescriptor ClosedRecordViolation = new(
        id: "CONSTRUCT013",
        title: "[ConstructClosed] hierarchy or switch exhaustiveness violation",
        messageFormat: "{0}",
        category: Category,
        defaultSeverity: DiagnosticSeverity.Error,
        isEnabledByDefault: true);
}
