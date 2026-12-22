using Avalonia;
using Construct.Avalonia;

namespace ConstructConformance;

// #region browser-entrypoint
internal static class Program
{
    public static Task Main(string[] args) =>
        ConstructBrowserApp.RunAsync<App>(args, builder => builder.WithInterFont());
}
// #endregion browser-entrypoint
