using Avalonia.Controls;
using Construct.Avalonia;
using ConstructConformance.Domain;
using ConstructConformance.Services;
using ConstructConformance.ViewModels;
using ConstructConformance.Views;

namespace ConstructConformance;

// #region single-declaration-canvas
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
// #endregion single-declaration-canvas
