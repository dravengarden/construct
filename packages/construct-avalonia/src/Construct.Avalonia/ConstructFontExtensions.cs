using Avalonia;
using Avalonia.Media;

namespace Construct.Avalonia;

/// <summary>
/// Font configuration helpers for deterministic WebAssembly rendering.
/// </summary>
public static class ConstructFontExtensions
{
    /// <summary>
    /// Adds a bundled fallback font family (for example CJK Regular/Bold <c>avares://</c> assets)
    /// alongside <see cref="AppBuilder.WithInterFont"/> so WebAssembly renders glyphs consistently
    /// without relying on host system fonts.
    /// </summary>
    public static AppBuilder WithConstructFallbackFont(this AppBuilder builder, string fontFamilyUri)
    {
        ArgumentNullException.ThrowIfNull(builder);
        ArgumentException.ThrowIfNullOrWhiteSpace(fontFamilyUri);
        return builder.With(new FontManagerOptions
        {
            FontFallbacks = [new FontFallback { FontFamily = new FontFamily(fontFamilyUri) }],
        });
    }
}
