namespace Construct.Avalonia;

/// <summary>
/// Single-theme selection for a Construct Avalonia Scene.
/// </summary>
public enum ConstructTheme
{
    Inherit = 0,
    Light = 1,
    Dark = 2,
}

/// <summary>
/// Multi-theme expansion for a Construct Avalonia Scene.
/// </summary>
public enum ConstructThemes
{
    None = 0,
    LightAndDark = 1,
}

/// <summary>
/// Declares an Avalonia Canvas container in a <c>*.canvas.cs</c> file.
/// Must decorate a single <c>static partial class</c> per file.
/// </summary>
[AttributeUsage(AttributeTargets.Class, AllowMultiple = false, Inherited = false)]
public sealed class ConstructCanvasAttribute(string title) : Attribute
{
    public string Title { get; } = title;

    /// <summary>
    /// Default desktop device catalogue id for scenes in this Canvas.
    /// </summary>
    public string DefaultDevice { get; set; } = "desktop-1280";
}

/// <summary>
/// Declares one Avalonia Scene method inside a <see cref="ConstructCanvasAttribute"/> class.
/// </summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false, Inherited = false)]
public sealed class ConstructSceneAttribute(string id) : Attribute
{
    public string Id { get; } = id;
    public string Section { get; set; } = "";
    public string Title { get; set; } = "";
    public string? Device { get; set; }
    public ConstructTheme Theme { get; set; } = ConstructTheme.Inherit;
    public ConstructThemes Themes { get; set; } = ConstructThemes.None;
}

/// <summary>
/// Marks an <c>abstract record</c> as a closed discriminated hierarchy checked by <c>CONSTRUCT013</c>
/// on C# 14 LTS. Requires both <c>private T()</c> and <c>private T(T original)</c> copy constructors
/// and nested <c>sealed record</c> cases.
/// </summary>
[AttributeUsage(AttributeTargets.Class, AllowMultiple = false, Inherited = false)]
public sealed class ConstructClosedAttribute : Attribute;
