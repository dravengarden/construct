using System.Collections.Immutable;
using System.Diagnostics;
using System.Diagnostics.CodeAnalysis;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Avalonia.Controls;
using Construct.Avalonia;
using Construct.Avalonia.Analyzers;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.Diagnostics;
using Microsoft.CodeAnalysis.Text;

var passed = 0;
var failed = 0;

void Test(string name, Action body)
{
    try
    {
        body();
        Console.WriteLine($"PASS  {name}");
        passed++;
    }
    catch (Exception ex)
    {
        Console.Error.WriteLine($"FAIL  {name}: {ex.Message}");
        failed++;
    }
}

void Assert(bool condition, string message)
{
    if (!condition)
    {
        throw new InvalidOperationException(message);
    }
}

var baseReferences = BuildMetadataReferences();

(ImmutableArray<Diagnostic> Diagnostics, GeneratorDriverRunResult GeneratorResult) Analyze(
    (string Path, string Content)[] sources,
    (string Path, string Content)[]? additionalFiles = null,
    Dictionary<string, string>? globalProps = null)
{
    var parseOptions = CSharpParseOptions.Default.WithLanguageVersion(LanguageVersion.Latest);
    var trees = sources.Select(s =>
        CSharpSyntaxTree.ParseText(
            SourceText.From(s.Content, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false), SourceHashAlgorithm.Sha256),
            parseOptions,
            path: s.Path)).ToArray();

    var compilation = CSharpCompilation.Create(
        "TestApp",
        trees,
        baseReferences,
        new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary, nullableContextOptions: NullableContextOptions.Enable));

    var props = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["build_property.ConstructWorktreeRoot"] = "/work",
        ["build_property.ConstructProjectRelativePath"] = "ui/App/App.csproj",
        ["build_property.TargetPlatformIdentifier"] = "browser",
    };
    if (globalProps is not null)
    {
        foreach (var kv in globalProps) props[kv.Key] = kv.Value;
    }

    var optionsProvider = new InMemoryConfigOptionsProvider(props);
    var addFiles = (additionalFiles ?? [])
        .Select(f => (AdditionalText)new InMemoryAdditionalText(f.Path, f.Content))
        .ToImmutableArray();

    var analyzers = ImmutableArray.Create<DiagnosticAnalyzer>(
        new ConstructCanvasAnalyzer(),
        new ClosedRecordAnalyzer());

    var analyzerOptions = new AnalyzerOptions(addFiles, optionsProvider);
    var withAnalyzers = compilation.WithAnalyzers(analyzers, analyzerOptions);
    var analyzerDiags = withAnalyzers.GetAnalyzerDiagnosticsAsync().GetAwaiter().GetResult();

    var generator = new ConstructCanvasGenerator();
    GeneratorDriver driver = CSharpGeneratorDriver.Create(
        generators: [generator.AsSourceGenerator()],
        additionalTexts: addFiles,
        parseOptions: parseOptions,
        optionsProvider: optionsProvider);
    driver = driver.RunGenerators(compilation);
    var genResult = driver.GetRunResult();

    return (analyzerDiags, genResult);
}

string ExtractManifestJson(GeneratorDriverRunResult result)
{
    var manifestTree = result.GeneratedTrees.FirstOrDefault(t => t.FilePath.EndsWith("ConstructManifest.g.cs", StringComparison.Ordinal));
    Assert(manifestTree is not null, "ConstructManifest.g.cs was not generated");
    const string prefix = "// CONSTRUCT_MANIFEST_BASE64:";
    var line = manifestTree!.GetText().Lines
        .Select(l => l.ToString())
        .FirstOrDefault(l => l.StartsWith(prefix, StringComparison.Ordinal));
    Assert(line is not null, "Missing CONSTRUCT_MANIFEST_BASE64 marker");
    return Encoding.UTF8.GetString(Convert.FromBase64String(line![prefix.Length..].Trim()));
}

const string ValidCanvas = """
using Avalonia.Controls;
using Construct.Avalonia;

namespace Demo;

[ConstructCanvas("Connect example", DefaultDevice = "desktop-1280")]
public static partial class ConnectCanvas
{
    [ConstructScene("connect-idle", Section = "Connect", Title = "Idle", Themes = ConstructThemes.LightAndDark)]
    public static Control Idle(ConstructSceneContext ctx) => new TextBlock { Text = ctx.Now.ToString("O") };

    [ConstructScene("connect-dark", Section = "Connect", Title = "Dark only", Device = "desktop-1920", Theme = ConstructTheme.Dark)]
    public static ConstructSceneView DarkOnly() => new ConstructSceneView { View = new Border() };
}
""";

Test("Valid canvas + ConstructThemes.LightAndDark generates exact manifest, SHA-256, and zero-reflection registry", () =>
{
    var (diags, gen) = Analyze([("/work/ui/App/Connect.canvas.cs", ValidCanvas)]);
    Assert(diags.Length == 0, $"Expected 0 diagnostics, got: {string.Join("; ", diags.Select(d => $"{d.Id}:{d.GetMessage()}"))}");

    var json = ExtractManifestJson(gen);
    using var doc = JsonDocument.Parse(json);
    var root = doc.RootElement;
    Assert(root.GetProperty("version").GetInt32() == 1, "version != 1");
    Assert(root.GetProperty("project").GetString() == "ui/App/App.csproj", "project mismatch");
    var canvases = root.GetProperty("canvases");
    Assert(canvases.GetArrayLength() == 1, "Expected 1 canvas");
    var c = canvases[0];
    Assert(c.GetProperty("canvasPath").GetString() == "ui/App/Connect.canvas.cs", "canvasPath mismatch");
    var expectedSha = "sha256:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(ValidCanvas))).ToLowerInvariant();
    Assert(c.GetProperty("sourceSha256").GetString() == expectedSha, $"sourceSha256 mismatch: {c.GetProperty("sourceSha256").GetString()} vs {expectedSha}");
    var scenes = c.GetProperty("scenes");
    Assert(scenes.GetArrayLength() == 2, "Expected 2 scenes");
    Assert(scenes[0].GetProperty("id").GetString() == "connect-idle", "scene 0 id");
    Assert(scenes[0].GetProperty("theme").GetString() == "light-and-dark", "scene 0 theme");
    Assert(scenes[0].GetProperty("device").GetString() == "desktop-1280", "scene 0 device");
    Assert(scenes[1].GetProperty("id").GetString() == "connect-dark", "scene 1 id");
    Assert(scenes[1].GetProperty("theme").GetString() == "dark", "scene 1 theme");
    Assert(scenes[1].GetProperty("device").GetString() == "desktop-1920", "scene 1 device");

    var regTree = gen.GeneratedTrees.First(t => t.FilePath.EndsWith("ConstructRegistry.g.cs", StringComparison.Ordinal));
    var regCode = regTree.GetText().ToString();
    Assert(regCode.Contains("[ModuleInitializer]"), "Missing ModuleInitializer");
    Assert(regCode.Contains("\"connect-idle\""), "Missing connect-idle dispatch");
    Assert(!regCode.Contains("System.Reflection"), "Registry must not use reflection");
});

Test("Empty project (0 *.canvas.cs) emits valid empty-canvases manifest and non-browser skips JSExport", () =>
{
    var (diags, gen) = Analyze(
        [("/work/ui/App/Helper.cs", "namespace Demo; public static class Helper { }")],
        globalProps: new() { ["build_property.TargetPlatformIdentifier"] = "" });
    Assert(diags.Length == 0, $"Unexpected diagnostics: {string.Join("; ", diags)}");
    var json = ExtractManifestJson(gen);
    using var doc = JsonDocument.Parse(json);
    Assert(doc.RootElement.GetProperty("canvases").GetArrayLength() == 0, "Expected empty canvases");
    var regTree = gen.GeneratedTrees.First(t => t.FilePath.EndsWith("ConstructRegistry.g.cs", StringComparison.Ordinal));
    Assert(!regTree.GetText().ToString().Contains("[JSExport]"), "Non-browser target should not emit JSExport");
});

Test("CONSTRUCT001 rejects nameof, const, interpolation, and cast/bitwise enum expressions", () =>
{
    const string bad = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas(nameof(BadCanvas))]
public static partial class BadCanvas
{
    private const string Sec = "Main";
    [ConstructScene("a", Section = Sec, Title = $"T{1}", Theme = (ConstructTheme)1)]
    public static Control A() => new Border();
    [ConstructScene("b", Section = "Main", Title = "B", Themes = ConstructThemes.LightAndDark | ConstructThemes.None)]
    public static Control B() => new Border();
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Bad.canvas.cs", bad)]);
    var c001 = diags.Where(d => d.Id == "CONSTRUCT001").ToList();
    Assert(c001.Count >= 5, $"Expected >=5 CONSTRUCT001 diagnostics, got {c001.Count}: {string.Join("; ", diags)}");
});

Test("CONSTRUCT002 rejects invalid scene id grammar", () =>
{
    const string bad = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Bad")]
public static partial class BadCanvas
{
    [ConstructScene("Bad_Scene", Section = "Main", Title = "Bad")]
    public static Control Bad() => new Border();
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Bad.canvas.cs", bad)]);
    Assert(diags.Any(d => d.Id == "CONSTRUCT002"), $"Expected CONSTRUCT002, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT003 rejects attributes outside *.canvas.cs and non-static-partial classes", () =>
{
    const string outside = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Outside")]
public static partial class OutsideCanvas
{
    [ConstructScene("s1", Section = "Main", Title = "One")]
    public static Control One() => new Border();
}
""";
    var (d1, _) = Analyze([("/work/ui/App/NotCanvas.cs", outside)]);
    Assert(d1.Count(d => d.Id == "CONSTRUCT003") >= 2, $"Expected CONSTRUCT003 outside *.canvas.cs, got: {string.Join("; ", d1)}");

    const string nonPartial = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("NonPartial")]
public class NotStaticPartial
{
    [ConstructScene("s1", Section = "Main", Title = "One")]
    public static Control One() => new Border();
}
""";
    var (d2, _) = Analyze([("/work/ui/App/Bad.canvas.cs", nonPartial)]);
    Assert(d2.Any(d => d.Id == "CONSTRUCT003"), $"Expected CONSTRUCT003 for non-static partial, got: {string.Join("; ", d2)}");
});

Test("CONSTRUCT004 rejects multiple [ConstructCanvas] types in one *.canvas.cs file", () =>
{
    const string multi = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("First")]
public static partial class FirstCanvas
{
    [ConstructScene("s1", Section = "Main", Title = "One")]
    public static Control One() => new Border();
}
[ConstructCanvas("Second")]
public static partial class SecondCanvas
{
    [ConstructScene("s2", Section = "Main", Title = "Two")]
    public static Control Two() => new Border();
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Multi.canvas.cs", multi)]);
    Assert(diags.Any(d => d.Id == "CONSTRUCT004"), $"Expected CONSTRUCT004, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT005 rejects duplicate scene ids and LightAndDark expanded frame collisions", () =>
{
    const string dup = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Dup")]
public static partial class DupCanvas
{
    [ConstructScene("dup-id", Section = "Main", Title = "Card", Themes = ConstructThemes.LightAndDark)]
    public static Control A() => new Border();
    [ConstructScene("dup-id", Section = "Main", Title = "Card · Light")]
    public static Control B() => new Border();
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Dup.canvas.cs", dup)]);
    Assert(diags.Count(d => d.Id == "CONSTRUCT005") >= 2, $"Expected >=2 CONSTRUCT005 diagnostics, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT006 rejects Scenes returning Window or instantiating Window in body", () =>
{
    const string win = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Win")]
public static partial class WinCanvas
{
    [ConstructScene("ret-win", Section = "Main", Title = "RetWin")]
    public static Window RetWin() => new Window();
    [ConstructScene("body-win", Section = "Main", Title = "BodyWin")]
    public static Control BodyWin() { _ = new Window(); return new Border(); }
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Win.canvas.cs", win)]);
    Assert(diags.Count(d => d.Id == "CONSTRUCT006") >= 2, $"Expected >=2 CONSTRUCT006, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT007 rejects non-desktop and unknown devices", () =>
{
    const string phone = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Phone", DefaultDevice = "iphone-15-pro")]
public static partial class PhoneCanvas
{
    [ConstructScene("s1", Section = "Main", Title = "One", Device = "ipad-pro-13")]
    public static Control One() => new Border();
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Phone.canvas.cs", phone)]);
    Assert(diags.Count(d => d.Id == "CONSTRUCT007") == 2, $"Expected 2 CONSTRUCT007, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT008 rejects conflicting Theme + Themes and missing Section/Title", () =>
{
    const string conflict = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Conf")]
public static partial class ConfCanvas
{
    [ConstructScene("s1", Section = "Main", Title = "One", Theme = ConstructTheme.Light, Themes = ConstructThemes.LightAndDark)]
    public static Control One() => new Border();
    [ConstructScene("s2", Section = "", Title = "")]
    public static Control Two() => new Border();
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Conf.canvas.cs", conflict)]);
    Assert(diags.Count(d => d.Id == "CONSTRUCT008") >= 2, $"Expected >=2 CONSTRUCT008, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT009 rejects invalid scene method signatures", () =>
{
    const string sig = """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Sig")]
public static partial class SigCanvas
{
    [ConstructScene("s1", Section = "Main", Title = "One")]
    private static Control PrivateScene() => new Border();
    [ConstructScene("s2", Section = "Main", Title = "Two")]
    public static string WrongReturn() => "nope";
    [ConstructScene("s3", Section = "Main", Title = "Three")]
    public static Control WrongParam(int x) => new Border();
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Sig.canvas.cs", sig)]);
    Assert(diags.Count(d => d.Id == "CONSTRUCT009") >= 3, $"Expected >=3 CONSTRUCT009, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT010 rejects *.canvas.cs missing [ConstructCanvas]", () =>
{
    var (diags, _) = Analyze([("/work/ui/App/Empty.canvas.cs", "namespace Demo; public static class Nothing { }")]);
    Assert(diags.Any(d => d.Id == "CONSTRUCT010"), $"Expected CONSTRUCT010, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT011 checks *.axaml AdditionalFiles for ReflectionBinding and x:CompileBindings=\"False\"", () =>
{
    const string goodXaml = """
<UserControl xmlns="https://github.com/avaloniaui" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" x:DataType="local:Vm">
  <TextBlock Text="{Binding Message}" />
</UserControl>
""";
    var (okDiags, _) = Analyze(
        [("/work/ui/App/Connect.canvas.cs", ValidCanvas)],
        [("/work/ui/App/Good.axaml", goodXaml)]);
    Assert(!okDiags.Any(d => d.Id == "CONSTRUCT011"), $"Unexpected CONSTRUCT011 on valid XAML: {string.Join("; ", okDiags)}");

    const string badXaml = """
<UserControl xmlns="https://github.com/avaloniaui" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" x:CompileBindings="False">
  <TextBlock Text="{ReflectionBinding Message}" />
</UserControl>
""";
    var (badDiags, _) = Analyze(
        [("/work/ui/App/Connect.canvas.cs", ValidCanvas)],
        [("/work/ui/App/Bad.axaml", badXaml)]);
    Assert(badDiags.Count(d => d.Id == "CONSTRUCT011") == 2, $"Expected 2 CONSTRUCT011, got: {string.Join("; ", badDiags)}");
});

Test("CONSTRUCT012 rejects ambient clock and randomness in *.canvas.cs only", () =>
{
    const string badAmbient = """
using System;
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Ambient")]
public static partial class AmbientCanvas
{
    [ConstructScene("s1", Section = "Main", Title = "One")]
    public static Control One()
    {
        _ = DateTime.Now;
        _ = DateTime.UtcNow;
        _ = DateTimeOffset.Now;
        _ = DateTimeOffset.UtcNow;
        _ = Random.Shared.Next();
        _ = new Random().Next();
        return new Border();
    }
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Ambient.canvas.cs", badAmbient)]);
    Assert(diags.Count(d => d.Id == "CONSTRUCT012") == 6, $"Expected 6 CONSTRUCT012, got: {string.Join("; ", diags)}");

    // Non-canvas file is allowed to construct real clock/random at platform boundary.
    const string nonCanvas = """
using System;
namespace Demo;
public static class ClockProd { public static DateTimeOffset Now() => DateTimeOffset.UtcNow; }
""";
    var (okDiags, _) = Analyze([("/work/ui/App/ClockProd.cs", nonCanvas)]);
    Assert(!okDiags.Any(d => d.Id == "CONSTRUCT012"), "Non-canvas file should not trigger CONSTRUCT012");
});

Test("CONSTRUCT013 accepts valid [ConstructClosed] hierarchy and exhaustive switches", () =>
{
    const string goodClosed = """
using System.Diagnostics;
using Construct.Avalonia;
namespace Demo;

[ConstructClosed]
public abstract record ConnectState
{
    private ConnectState() { }
    public sealed record Idle : ConnectState;
    public sealed record Connecting : ConnectState;
    public sealed record Connected(string Host) : ConnectState;
    public sealed record Failed(string Reason) : ConnectState;
}

public static class Logic
{
    public static string Text(ConnectState s) => s switch
    {
        ConnectState.Idle => "idle",
        ConnectState.Connecting => "connecting",
        ConnectState.Connected c => c.Host,
        ConnectState.Failed { Reason: var r } => r,
        _ => throw new UnreachableException(),
    };

    public static string Statement(ConnectState s)
    {
        switch (s)
        {
            case ConnectState.Idle:
            case ConnectState.Connecting:
                return "busy";
            case ConnectState.Connected c:
                return c.Host;
            case ConnectState.Failed f:
                return f.Reason;
            default:
                throw new UnreachableException();
        }
    }
}
""";
    var (diags, _) = Analyze([("/work/ui/App/Closed.cs", goodClosed)]);
    Assert(!diags.Any(d => d.Id == "CONSTRUCT013"), $"Expected 0 CONSTRUCT013, got: {string.Join("; ", diags)}");
});

Test("CONSTRUCT013 rejects missing private constructor, external copy-ctor derivation, new unhandled case, guarded when, and partial property/positional patterns", () =>
{
    // 1. Missing private default constructor
    const string missingCtor = """
using Construct.Avalonia;
namespace Demo;
[ConstructClosed]
public abstract record BadState
{
    public sealed record A : BadState;
}
""";
    var (d1, _) = Analyze([("/work/ui/App/S1.cs", missingCtor)]);
    Assert(d1.Any(d => d.Id == "CONSTRUCT013" && d.GetMessage().Contains("private BadState()")), $"Expected missing private ctor error, got: {string.Join("; ", d1)}");

    // 2. External derivation via C# 14 synthesized protected copy constructor
    const string externalDerivation = """
using Construct.Avalonia;
namespace Demo;
[ConstructClosed]
public abstract record ClosedOne
{
    private ClosedOne() { }
    public sealed record A : ClosedOne;
}
public sealed record Sneaky : ClosedOne
{
    public Sneaky(ClosedOne other) : base(other) { }
}
""";
    var (d2, _) = Analyze([("/work/ui/App/S2.cs", externalDerivation)]);
    Assert(d2.Any(d => d.Id == "CONSTRUCT013" && d.GetMessage().Contains("Sneaky")), $"Expected external derivation error, got: {string.Join("; ", d2)}");

    // 3. New case added, guarded `when`, partial property pattern, partial positional pattern
    const string switchGaps = """
using System.Diagnostics;
using Construct.Avalonia;
namespace Demo;
[ConstructClosed]
public abstract record State
{
    private State() { }
    public sealed record Idle : State;
    public sealed record Connected(string Host) : State;
    public sealed record Reconnecting : State;
}
public static class Gaps
{
    // Missing Reconnecting even with wildcard _
    public static string MissingCase(State s) => s switch
    {
        State.Idle => "idle",
        State.Connected c => c.Host,
        _ => throw new UnreachableException(),
    };
    // Guarded `when` does not satisfy coverage for Connected
    public static string GuardedWhen(State s) => s switch
    {
        State.Idle => "idle",
        State.Connected c when c.Host.Length > 0 => c.Host,
        State.Reconnecting => "reconnecting",
        _ => throw new UnreachableException(),
    };
    // Partial property pattern does not satisfy coverage for Connected
    public static string PartialProp(State s) => s switch
    {
        State.Idle => "idle",
        State.Connected { Host: "local" } => "local",
        State.Reconnecting => "reconnecting",
        _ => throw new UnreachableException(),
    };
    // Partial positional pattern does not satisfy coverage for Connected
    public static string PartialPos(State s) => s switch
    {
        State.Idle => "idle",
        State.Connected("local") => "local",
        State.Reconnecting => "reconnecting",
        _ => throw new UnreachableException(),
    };
}
""";
    var (d3, _) = Analyze([("/work/ui/App/S3.cs", switchGaps)]);
    var c013 = d3.Where(d => d.Id == "CONSTRUCT013").ToList();
    Assert(c013.Count == 4, $"Expected 4 CONSTRUCT013 errors for 4 switch gaps, got {c013.Count}: {string.Join("; ", c013.Select(x => x.GetMessage()))}");
});

Test("MSBuild incremental WriteConstructManifest: initial build, deleted generated dir recovery, no-op rebuild, deleting last scene, and compile error recovery", () =>
{
    var tmpRoot = Path.Combine(Path.GetTempPath(), $"construct-msbuild-test-{Guid.NewGuid():N}");
    var nugetOut = Path.Combine(tmpRoot, "local-nuget");
    var appDir = Path.Combine(tmpRoot, "app");
    Directory.CreateDirectory(nugetOut);
    Directory.CreateDirectory(appDir);
    try
    {
        var sdkProject = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../src/Construct.Avalonia/Construct.Avalonia.csproj"));
        RunDotnet($"pack \"{sdkProject}\" -c Debug --no-restore -o \"{nugetOut}\"", tmpRoot);

        // Ensure freshly packed Construct.Avalonia is unpacked cleanly rather than reusing an older cache entry.
        var nugetCache = Environment.GetEnvironmentVariable("NUGET_PACKAGES");
        if (!string.IsNullOrEmpty(nugetCache))
        {
            var cachedSelf = Path.Combine(nugetCache, "construct.avalonia");
            if (Directory.Exists(cachedSelf)) Directory.Delete(cachedSelf, recursive: true);
        }

        File.WriteAllText(Path.Combine(appDir, "NuGet.Config"), $"""
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <add key="construct-local" value="{nugetOut}" />
  </packageSources>
</configuration>
""");
        File.WriteAllText(Path.Combine(appDir, "Sample.csproj"), """
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <LangVersion>14</LangVersion>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Construct.Avalonia" Version="0.1.0" />
  </ItemGroup>
</Project>
""");
        var canvasFile = Path.Combine(appDir, "Demo.canvas.cs");
        File.WriteAllText(canvasFile, ValidCanvas);

        var env = new Dictionary<string, string>
        {
            ["ConstructWorktreeRoot"] = appDir,
        };
        var extraArgs = $"-p:ConstructWorktreeRoot=\"{appDir}\" -p:ConstructProjectRelativePath=Sample.csproj";
        var manifestPath = Path.Combine(appDir, "bin", "Debug", "net10.0", "wwwroot", "_construct", "manifest.json");
        var genDir = Path.Combine(appDir, "obj", "Debug", "net10.0", "generated");

        // 1. Initial build
        RunDotnet($"build \"{Path.Combine(appDir, "Sample.csproj")}\" -c Debug {extraArgs}", appDir, env);
        Assert(File.Exists(manifestPath), $"manifest.json missing after initial build: {manifestPath}");
        using (var doc = JsonDocument.Parse(File.ReadAllText(manifestPath)))
        {
            Assert(doc.RootElement.GetProperty("canvases").GetArrayLength() == 1, "Expected 1 canvas after initial build");
        }

        // 2. Delete generated directory -> CustomAdditionalCompileOutputs must trigger CoreCompile & regenerate
        Assert(Directory.Exists(genDir), $"Expected generated dir at {genDir}");
        Directory.Delete(genDir, recursive: true);
        File.Delete(manifestPath);
        RunDotnet($"build \"{Path.Combine(appDir, "Sample.csproj")}\" -c Debug --no-restore {extraArgs}", appDir, env);
        Assert(File.Exists(manifestPath), "manifest.json was not regenerated after deleting construct-generated");

        // 3. No-op rebuild
        RunDotnet($"build \"{Path.Combine(appDir, "Sample.csproj")}\" -c Debug --no-restore {extraArgs}", appDir, env);
        Assert(File.Exists(manifestPath), "manifest.json missing after no-op rebuild");

        // 4. Delete last canvas file -> manifest.json must cleanly reset to canvases: []
        File.Delete(canvasFile);
        RunDotnet($"build \"{Path.Combine(appDir, "Sample.csproj")}\" -c Debug --no-restore {extraArgs}", appDir, env);
        using (var doc = JsonDocument.Parse(File.ReadAllText(manifestPath)))
        {
            Assert(doc.RootElement.GetProperty("canvases").GetArrayLength() == 0, "Expected 0 canvases after deleting last *.canvas.cs");
        }

        // 5. Compile error fails cleanly, then recovery restores manifest
        File.WriteAllText(canvasFile, """
using Avalonia.Controls;
using Construct.Avalonia;
namespace Demo;
[ConstructCanvas("Bad", DefaultDevice = "iphone-15-pro")]
public static partial class BadCanvas
{
    [ConstructScene("s1", Section = "Main", Title = "One")]
    public static Control One() => new Border();
}
""");
        var badExit = RunDotnetAllowFail($"build \"{Path.Combine(appDir, "Sample.csproj")}\" -c Debug --no-restore {extraArgs}", appDir, env);
        Assert(badExit.ExitCode != 0 && badExit.Output.Contains("CONSTRUCT007"), $"Expected CONSTRUCT007 build failure, got exit={badExit.ExitCode}: {badExit.Output}");

        File.WriteAllText(canvasFile, ValidCanvas);
        RunDotnet($"build \"{Path.Combine(appDir, "Sample.csproj")}\" -c Debug --no-restore {extraArgs}", appDir, env);
        using (var doc = JsonDocument.Parse(File.ReadAllText(manifestPath)))
        {
            Assert(doc.RootElement.GetProperty("canvases").GetArrayLength() == 1, "Expected recovery to 1 canvas");
        }
    }
    finally
    {
        try { Directory.Delete(tmpRoot, recursive: true); } catch { }
    }
});

Test("ConstructSceneContext.Track awaits finite tasks and fails closed on non-settling tasks", () =>
{
    var ctx = new ConstructSceneContext(
        "canvas:test",
        "scene-async",
        DateTimeOffset.FromUnixTimeMilliseconds(1780401600000),
        "en-GB",
        "UTC",
        ConstructSceneContext.ComputeSeed("canvas:test", "scene-async"),
        1280,
        800,
        isCapture: true,
        CancellationToken.None);

    // Finite setup task completes cleanly.
    var completed = false;
    ctx.Track(Task.Delay(15).ContinueWith(_ => completed = true));
    ctx.AwaitTrackedTasksAsync(CancellationToken.None).GetAwaiter().GetResult();
    Assert(completed, "Expected finite tracked task to complete");

    // Non-settling tracked task fails closed with OperationCanceledException when bounded deadline expires,
    // and remains tracked rather than silently dropped.
    var never = new TaskCompletionSource();
    ctx.Track(never.Task);
    var timedOut = false;
    using (var cts = new CancellationTokenSource(40))
    {
        try
        {
            ctx.AwaitTrackedTasksAsync(cts.Token).GetAwaiter().GetResult();
        }
        catch (OperationCanceledException)
        {
            timedOut = true;
        }
    }
    Assert(timedOut, "Expected non-settling tracked task to fail closed on deadline");

    // Completing the task afterwards allows subsequent wait to drain cleanly.
    never.SetResult();
    ctx.AwaitTrackedTasksAsync(CancellationToken.None).GetAwaiter().GetResult();
});

Console.WriteLine($"Summary: {passed} passed, {failed} failed");
return failed == 0 ? 0 : 1;

static (int ExitCode, string Output) RunDotnetAllowFail(string args, string cwd, Dictionary<string, string>? env = null)
{
    var psi = new ProcessStartInfo("dotnet", args)
    {
        WorkingDirectory = cwd,
        RedirectStandardOutput = true,
        RedirectStandardError = true,
        UseShellExecute = false,
    };
    psi.Environment["DOTNET_CLI_TELEMETRY_OPTOUT"] = "1";
    psi.Environment["DOTNET_NOLOGO"] = "1";
    if (env is not null)
    {
        foreach (var kv in env) psi.Environment[kv.Key] = kv.Value;
    }
    using var proc = Process.Start(psi) ?? throw new InvalidOperationException("Failed to start dotnet");
    var stdout = proc.StandardOutput.ReadToEnd();
    var stderr = proc.StandardError.ReadToEnd();
    proc.WaitForExit();
    return (proc.ExitCode, stdout + "\n" + stderr);
}

static void RunDotnet(string args, string cwd, Dictionary<string, string>? env = null)
{
    var res = RunDotnetAllowFail(args, cwd, env);
    if (res.ExitCode != 0)
    {
        throw new InvalidOperationException($"dotnet {args} failed (exit {res.ExitCode}):\n{res.Output}");
    }
}

static ImmutableArray<MetadataReference> BuildMetadataReferences()
{
    var trusted = (AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") as string ?? "")
        .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries);
    var refs = new List<MetadataReference>();
    var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach (var path in trusted)
    {
        if (seen.Add(path) && File.Exists(path))
        {
            refs.Add(MetadataReference.CreateFromFile(path));
        }
    }
    foreach (var asm in new[] { typeof(ConstructCanvasAttribute).Assembly, typeof(Control).Assembly, typeof(UnreachableException).Assembly })
    {
        if (!string.IsNullOrEmpty(asm.Location) && seen.Add(asm.Location))
        {
            refs.Add(MetadataReference.CreateFromFile(asm.Location));
        }
    }
    return refs.ToImmutableArray();
}

sealed class InMemoryAdditionalText(string path, string content) : AdditionalText
{
    public override string Path { get; } = path;
    public override SourceText GetText(CancellationToken cancellationToken = default) =>
        SourceText.From(content, Encoding.UTF8);
}

sealed class InMemoryConfigOptionsProvider(Dictionary<string, string> globalProps) : AnalyzerConfigOptionsProvider
{
    private readonly InMemoryConfigOptions _global = new(globalProps);
    private readonly InMemoryConfigOptions _empty = new(new Dictionary<string, string>());
    public override AnalyzerConfigOptions GlobalOptions => _global;
    public override AnalyzerConfigOptions GetOptions(SyntaxTree tree) => _empty;
    public override AnalyzerConfigOptions GetOptions(AdditionalText textFile) => _empty;
}

sealed class InMemoryConfigOptions(Dictionary<string, string> values) : AnalyzerConfigOptions
{
    public override bool TryGetValue(string key, [NotNullWhen(true)] out string? value) =>
        values.TryGetValue(key, out value);
}
