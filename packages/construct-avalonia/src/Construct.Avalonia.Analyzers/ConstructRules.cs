using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace Construct.Avalonia.Analyzers;

internal static class ConstructRules
{
    public const string CanvasAttributeMetadataName = "Construct.Avalonia.ConstructCanvasAttribute";
    public const string SceneAttributeMetadataName = "Construct.Avalonia.ConstructSceneAttribute";
    public const string ClosedAttributeMetadataName = "Construct.Avalonia.ConstructClosedAttribute";
    public const string ThemeEnumMetadataName = "Construct.Avalonia.ConstructTheme";
    public const string ThemesEnumMetadataName = "Construct.Avalonia.ConstructThemes";
    public const string SceneContextMetadataName = "Construct.Avalonia.ConstructSceneContext";
    public const string SceneViewMetadataName = "Construct.Avalonia.ConstructSceneView";
    public const string ControlMetadataName = "Avalonia.Controls.Control";
    public const string WindowMetadataName = "Avalonia.Controls.Window";
    public const string DefaultDesktopDevice = "desktop-1280";
    public const int MaxExpandedFrames = 512;

    public static readonly HashSet<string> DesktopDevices = new(StringComparer.Ordinal)
    {
        "desktop-1280",
        "desktop-1470",
        "desktop-1512",
        "desktop-1728",
        "desktop-1920",
        "desktop-2560",
    };

    private static readonly Regex SceneIdRegex = new("^[a-z0-9][a-z0-9-]{0,63}$", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static bool IsValidSceneId(string value) =>
        !string.IsNullOrEmpty(value) && SceneIdRegex.IsMatch(value);

    public static bool IsCanvasFilePath(string? filePath) =>
        !string.IsNullOrEmpty(filePath) && filePath!.EndsWith(".canvas.cs", StringComparison.Ordinal);

    public static string NormalizeRelativePath(string fullPath, string? rootDir)
    {
        var normalizedFull = fullPath.Replace('\\', '/');
        if (!string.IsNullOrEmpty(rootDir))
        {
            var normalizedRoot = rootDir!.Replace('\\', '/').TrimEnd('/');
            if (normalizedFull.StartsWith(normalizedRoot + "/", StringComparison.Ordinal))
            {
                return normalizedFull.Substring(normalizedRoot.Length + 1);
            }
        }
        return normalizedFull.TrimStart('/');
    }
}
