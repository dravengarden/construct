using System.Runtime.InteropServices;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Headless;
using Avalonia.Media.Imaging;
using Avalonia.Styling;
using ConstructConformance;
using ConstructConformance.Domain;
using ConstructConformance.Services;
using ConstructConformance.ViewModels;
using ConstructConformance.Views;

// Headless Skia render check proving ConstructConformance's ConnectView renders
// real non-blank, multi-color pixels inside a pure offline Nix sandbox without X11/Wayland.
AppBuilder.Configure<App>()
    .UseHeadless(new AvaloniaHeadlessPlatformOptions { UseHeadlessDrawing = false })
    .UseSkia()
    .WithInterFont()
    .SetupWithoutStarting();

if (Application.Current is not null)
{
    Application.Current.RequestedThemeVariant = ThemeVariant.Light;
}

var view = new ConnectView
{
    Width = 640,
    Height = 400,
    DataContext = new ConnectViewModel(
        new ConnectState.Connected("hawk.stormbird.xyz"),
        new FakeConnector(new DateTimeOffset(2026, 12, 22, 0, 0, 0, TimeSpan.Zero)),
        initialAddress: "hawk.stormbird.xyz"),
};

var window = new Window
{
    Width = 640,
    Height = 400,
    Content = view,
};
window.Show();
window.UpdateLayout();

using var rtb = new RenderTargetBitmap(new PixelSize(640, 400), new Vector(96, 96));
rtb.Render(window);

var stride = 640 * 4;
var buffer = new byte[stride * 400];
var handle = GCHandle.Alloc(buffer, GCHandleType.Pinned);
try
{
    rtb.CopyPixels(new PixelRect(0, 0, 640, 400), handle.AddrOfPinnedObject(), buffer.Length, stride);
}
finally
{
    handle.Free();
}

var uniqueColors = new HashSet<uint>();
var nonTransparent = 0;
for (var i = 0; i < buffer.Length; i += 4)
{
    var pixel = BitConverter.ToUInt32(buffer, i);
    if (buffer[i + 3] > 0) nonTransparent++;
    if (uniqueColors.Count < 1024) uniqueColors.Add(pixel);
}

Console.WriteLine($"Headless Skia render ok: nonTransparent={nonTransparent}, uniqueColors={uniqueColors.Count}");
if (nonTransparent < 10000 || uniqueColors.Count < 8)
{
    Console.Error.WriteLine("Headless Skia render produced blank or degenerate output");
    return 1;
}

return 0;
