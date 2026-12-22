# Construct Avalonia WebAssembly Authoring Guideline

This guide defines how to author Avalonia `.NET 10 / C# 14` LTS screens and single-declaration
`*.canvas.cs` Scenes for Construct WebAssembly review. It deliberately separates **official Avalonia
conventions** from **Construct opinions**, and **mechanical compiler/analyzer checks** from
**review-only guidance** so no rule claims more static enforcement than exists.

## Project defaults (`.NET 10 / C# 14` LTS)

Enable these settings in every Avalonia UI and browser project:

```xml
<PropertyGroup>
  <TargetFramework>net10.0-browser</TargetFramework>
  <Nullable>enable</Nullable>
  <LangVersion>14</LangVersion>
  <AvaloniaUseCompiledBindingsByDefault>true</AvaloniaUseCompiledBindingsByDefault>
  <WarningsAsErrors>CS8509;CS8524</WarningsAsErrors>
  <InvariantGlobalization>true</InvariantGlobalization>
  <TrimMode>full</TrimMode>
  <RunAOTCompilation Condition="'$(RunAOTCompilation)' == ''">false</RunAOTCompilation>
</PropertyGroup>
```

Reference `Construct.Avalonia` (`0.1.0`) from Construct's bundled local NuGet feed (passed
automatically by `construct dev` and `construct check`). Use interpreter Debug mode
(`RunAOTCompilation=false`) during interactive development for a <= 10 s warm edit-to-pixels loop.

## Rules (`A1`–`A8`)

| # | Origin | Rule | Checked |
| --- | --- | --- | --- |
| A1 | Official | Use MVVM + XAML with `CommunityToolkit.Mvvm` (`ObservableObject`, `[ObservableProperty]`, `[RelayCommand]`). | Review |
| A2 | Official | Use compiled bindings everywhere (`x:DataType` on views and `DataTemplate`s; no `ReflectionBinding` or local `x:CompileBindings="False"`). | XAML compiler (`AvaloniaUseCompiledBindingsByDefault=true`); `CONSTRUCT011` inspects `*.axaml` `AdditionalFiles` in analyzer-referenced projects for `ReflectionBinding` and `x:CompileBindings="False"`; `x:DataType` completeness on `DataTemplate`s and UI projects without the analyzer is Review |
| A3 | Official | Keep `*.axaml.cs` code-behind view-only (focus, animation, visual-tree wiring; no domain state or service I/O). | Review |
| A4 | Construct | Author every screen as a `UserControl`; `Window` is only a thin desktop shell. | `CONSTRUCT006` rejects Scenes returning or constructing `Window` |
| A5 | Construct | Model domain data as immutable `record`s and mutually exclusive states as closed hierarchies: on C# 14 mark an `abstract record` with `[ConstructClosed]`, `private T()` constructor, and nested `sealed record` cases (ending switches with `_ => throw new UnreachableException()` for `CS8509`); on C# 15 use `closed record`. Avoid parallel status booleans. | `CONSTRUCT013` validates `[ConstructClosed]` record structure, rejects external/non-sealed derivations (including derivations via C# 14's synthesized `protected` copy constructor) in the compilation, and verifies unconditional type-pattern coverage of every nested case (guarded `when`, partial property/positional patterns, and `_` do not satisfy coverage; because C# 14 `CS8878` forbids `private` copy constructors on non-sealed records, cross-assembly closure without the analyzer requires C# 15 `closed record`); `CS8509`/`CS8524` check enums; parallel booleans by Review |
| A6 | Construct | Keep branching, validation, and transitions in pure static functions; return expected failures as values, not exceptions. | Review |
| A7 | Construct | Keep ViewModels thin (state, commands, injected service calls, pure-logic delegation). | Review |
| A8 | Construct | Inject I/O, clock (`Func<DateTimeOffset>` / `TimeProvider`), randomness, and platform services at the boundary so Scenes construct real Views with `ConstructSceneContext`. | `CONSTRUCT012` rejects `DateTime.Now`/`UtcNow`, `DateTimeOffset.Now`/`UtcNow`, `Random.Shared`, and parameterless `new Random()` in `*.canvas.cs` |

## Verified conformance examples

Every snippet below is extracted from and verified against
[`packages/conformance/avalonia/`](../../packages/conformance/avalonia/ConstructConformance.csproj).

### Domain state and pure logic (A5, A6)

On C# 14 LTS, mark the `abstract record` with `[ConstructClosed]` and `private T()`, keep all
cases as nested `sealed record`s, and end exhaustive switches with `_ => throw new UnreachableException()`
so `CS8509` stays an error while `CONSTRUCT013` verifies every nested case is handled unconditionally
and blocks external derivations (including derivations calling C# 14's synthesized `protected` copy
constructor, which `CS8878` forbids marking `private` on a non-sealed record):

<!-- snippet: packages/conformance/avalonia/Domain/ConnectState.cs#closed-state -->
```csharp
[ConstructClosed]
public abstract record ConnectState
{
    private ConnectState() { }

    public sealed record Idle : ConnectState;
    public sealed record Connecting : ConnectState;
    public sealed record Connected(string Host) : ConnectState;
    public sealed record Failed(string Reason) : ConnectState;
}

public static class ConnectLogic
{
    public static string StatusText(ConnectState state) => state switch
    {
        ConnectState.Idle => "Enter a host address",
        ConnectState.Connecting => "Connecting…",
        ConnectState.Connected c => $"Connected to {c.Host}",
        ConnectState.Failed f => f.Reason,
        _ => throw new UnreachableException(),
    };

    public static ConnectState ValidateAddress(string? raw)
    {
        var trimmed = (raw ?? "").Trim();
        if (trimmed.Length == 0)
        {
            return new ConnectState.Failed("Address is required");
        }
        if (trimmed.Contains(' ', StringComparison.Ordinal))
        {
            return new ConnectState.Failed("Address must not contain spaces");
        }
        return new ConnectState.Connected(trimmed);
    }
}
```

### Injected service boundary (A8)

<!-- snippet: packages/conformance/avalonia/Services/IConnector.cs#boundary-injection -->
```csharp
public interface IConnector
{
    Task<ConnectState> ConnectAsync(string address, CancellationToken cancellationToken);
}

public sealed class FakeConnector(DateTimeOffset now, Func<string, ConnectState>? respond = null) : IConnector
{
    public DateTimeOffset CreatedAt { get; } = now;

    public Task<ConnectState> ConnectAsync(string address, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var result = respond?.Invoke(address) ?? ConnectLogic.ValidateAddress(address);
        return Task.FromResult(result);
    }

    public static FakeConnector FromContext(ConstructSceneContext ctx, Func<string, ConnectState>? respond = null) =>
        new(ctx.Now, respond);
}
```

### Thin ViewModel (A1, A7)

<!-- snippet: packages/conformance/avalonia/ViewModels/ConnectViewModel.cs#thin-viewmodel -->
```csharp
public sealed partial class ConnectViewModel(
    ConnectState initialState,
    IConnector connector,
    string initialAddress = "") : ObservableObject
{
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(StatusText))]
    [NotifyPropertyChangedFor(nameof(IsError))]
    private ConnectState _state = initialState;

    [ObservableProperty]
    private string _address = initialAddress;

    public string StatusText => ConnectLogic.StatusText(State);

    public bool IsError => State is ConnectState.Failed;

    [RelayCommand]
    private async Task ConnectAsync(CancellationToken cancellationToken)
    {
        State = new ConnectState.Connecting();
        State = await connector.ConnectAsync(Address, cancellationToken);
    }
}
```

### Compiled `UserControl` view and view-only code-behind (A2, A3, A4)

<!-- snippet: packages/conformance/avalonia/Views/ConnectView.axaml#compiled-view -->
```xml
  <Border Padding="32" Background="{DynamicResource SystemRegionBrush}">
    <StackPanel MaxWidth="460" Spacing="16" VerticalAlignment="Center" HorizontalAlignment="Center">
      <TextBlock Text="Construct Avalonia Conformance"
                 FontSize="22"
                 FontWeight="SemiBold" />
      <TextBlock Text="Single-declaration C# WebAssembly scene with compiled bindings and closed record state."
                 TextWrapping="Wrap"
                 Opacity="0.8" />
      <TextBox x:Name="AddressBox"
               PlaceholderText="hawk.stormbird.xyz"
               Text="{Binding Address, Mode=TwoWay}" />
      <Button x:Name="ConnectButton"
              Content="Connect"
              Command="{Binding ConnectCommand}"
              HorizontalAlignment="Left"
              Padding="20,8" />
      <Border Padding="12,10" CornerRadius="6" BorderThickness="1" BorderBrush="{DynamicResource SystemControlForegroundBaseMediumLowBrush}">
        <TextBlock x:Name="StatusTextBlock"
                   Text="{Binding StatusText}"
                   FontWeight="Medium" />
      </Border>
    </StackPanel>
  </Border>
```

<!-- snippet: packages/conformance/avalonia/Views/ConnectView.axaml.cs#view-codebehind -->
```csharp
public partial class ConnectView : UserControl
{
    public ConnectView()
    {
        InitializeComponent();
    }
}
```

### Single-declaration Canvas & Scenes (`*.canvas.cs`)

Declare each Canvas once in a `*.canvas.cs` file inside your `net10.0-browser` project.
All string arguments must be C# string literals, `Theme`/`Themes` must be direct `ConstructTheme.*`
or `ConstructThemes.*` enum members, and devices must be desktop catalogue ids (`desktop-1280`,
`desktop-1470`, `desktop-1512`, `desktop-1728`, `desktop-1920`, `desktop-2560`):

<!-- snippet: packages/conformance/avalonia/Connect.canvas.cs#single-declaration-canvas -->
```csharp
[ConstructCanvas("Connect conformance", DefaultDevice = "desktop-1280")]
public static partial class ConnectCanvas
{
    [ConstructScene("connect-idle", Section = "Connect", Title = "Idle", Themes = ConstructThemes.LightAndDark)]
    public static Control Idle(ConstructSceneContext ctx) =>
        new ConnectView
        {
            DataContext = new ConnectViewModel(
                new ConnectState.Idle(),
                FakeConnector.FromContext(ctx),
                initialAddress: "hawk.stormbird.xyz"),
        };

    [ConstructScene("connect-connected", Section = "Connect", Title = "Connected", Device = "desktop-1470", Theme = ConstructTheme.Light)]
    public static Control Connected(ConstructSceneContext ctx) =>
        new ConnectView
        {
            DataContext = new ConnectViewModel(
                new ConnectState.Connected("hawk.stormbird.xyz"),
                FakeConnector.FromContext(ctx),
                initialAddress: "hawk.stormbird.xyz"),
        };

    [ConstructScene("connect-failed", Section = "Connect", Title = "Failed", Themes = ConstructThemes.LightAndDark)]
    public static Control Failed(ConstructSceneContext ctx) =>
        new ConnectView
        {
            DataContext = new ConnectViewModel(
                new ConnectState.Failed("Authentication failed"),
                FakeConnector.FromContext(ctx),
                initialAddress: "hawk.stormbird.xyz"),
        };

    [ConstructScene("connect-async-ready", Section = "Lifecycle", Title = "Async setup", Theme = ConstructTheme.Dark)]
    public static ConstructSceneView AsyncReady(ConstructSceneContext ctx)
    {
        var vm = new ConnectViewModel(
            new ConnectState.Idle(),
            FakeConnector.FromContext(ctx),
            initialAddress: "falcon.stormbird.xyz");
        var view = new ConnectView { DataContext = vm };

        // Finite setup task tracked via ctx.Track and ReadyAsync.
        var setup = Task.Run(async () =>
        {
            await Task.Delay(15, ctx.CancellationToken);
        }, ctx.CancellationToken);
        ctx.Track(setup);

        return new ConstructSceneView
        {
            View = view,
            ReadyAsync = async ct =>
            {
                await setup.WaitAsync(ct);
                await vm.ConnectCommand.ExecuteAsync(null);
            },
        };
    }
}
```

### Browser entry point and CJK font bundling

<!-- snippet: packages/conformance/avalonia/Program.cs#browser-entrypoint -->
```csharp
internal static class Program
{
    public static Task Main(string[] args) =>
        ConstructBrowserApp.RunAsync<App>(args, builder => builder.WithInterFont());
}
```

WebAssembly has no access to host system fonts. Always chain `.WithInterFont()` for Latin glyphs,
and for CJK or domain-specific scripts embed Regular and Bold `.otf`/`.ttf` files as
`<AvaloniaResource Include="Fonts/*.otf" />` and register them with
`.WithConstructFallbackFont("avares://MyApp.Browser/Fonts#MyFallbackFamily")`.

## Workflow and v1 scope

1. Enter a shell providing Construct's pinned `.NET 10` + `wasm-tools` toolchain
   (`nix develop .#avalonia` or `packages.x86_64-linux.dotnet-wasm`).
2. Run `construct dev` in your worktree. Pure-C# worktrees skip Vite; mixed TS+C# worktrees serve
   both on one origin while rejecting sibling `<Name>.canvas.ts` / `<Name>.canvas.cs` collisions.
3. Canvas overview renders crisp 1× screenshots (`overviewMode: "thumbnail"`) with zero live WASM
   iframes; opening Focus or Page mounts one interactive WASM iframe on demand and disposes it
   immediately on return to Canvas.
4. Validate statically or online with:

```sh
construct check path/to/Connect.canvas.cs --offline --json
construct check path/to/Connect.canvas.cs --json
```

5. Desktop catalogue devices only (`portrait`, `browser`) in v1; mobile/tablet, F#, multi-window
   dialogs, Avalonia Variants/Flows, Story Bar controls, and AOT WASM are out of scope in v1.
