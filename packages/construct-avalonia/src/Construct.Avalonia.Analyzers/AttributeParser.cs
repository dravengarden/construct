using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

namespace Construct.Avalonia.Analyzers;

internal sealed record ParsedScene(
    string Id,
    string Section,
    string Title,
    string Device,
    string ThemeMode,
    int Line,
    int Column,
    string FullyQualifiedTypeName,
    string MethodName,
    bool TakesContext,
    bool ReturnsSceneView,
    Location Location);

internal sealed record ParsedCanvas(
    string FilePath,
    string SourceSha256,
    string Title,
    string DefaultDevice,
    string FullyQualifiedTypeName,
    Location Location,
    List<ParsedScene> Scenes);

internal static class AttributeParser
{
    public static bool IsDerivedFrom(ITypeSymbol? type, INamedTypeSymbol? baseType)
    {
        if (type is null || baseType is null)
        {
            return false;
        }
        var current = type;
        while (current is not null)
        {
            if (SymbolEqualityComparer.Default.Equals(current, baseType))
            {
                return true;
            }
            current = current.BaseType;
        }
        return false;
    }

    public static bool TryGetLiteralString(ExpressionSyntax expr, out string value)
    {
        if (expr is LiteralExpressionSyntax lit && lit.IsKind(SyntaxKind.StringLiteralExpression))
        {
            value = lit.Token.ValueText;
            return true;
        }
        value = "";
        return false;
    }

    public static bool TryGetDirectEnumMember(
        ExpressionSyntax expr,
        SemanticModel model,
        INamedTypeSymbol expectedEnum,
        out string memberName)
    {
        memberName = "";
        if (expr is not MemberAccessExpressionSyntax ma || !ma.IsKind(SyntaxKind.SimpleMemberAccessExpression))
        {
            return false;
        }
        var symbol = model.GetSymbolInfo(ma).Symbol;
        if (symbol is not IFieldSymbol field || !field.HasConstantValue)
        {
            return false;
        }
        if (!SymbolEqualityComparer.Default.Equals(field.ContainingType, expectedEnum))
        {
            return false;
        }
        memberName = field.Name;
        return true;
    }

    public static string ComputeSourceSha256(SourceText text)
    {
        if (text.ChecksumAlgorithm == SourceHashAlgorithm.Sha256)
        {
            var checksum = text.GetChecksum();
            if (!checksum.IsDefaultOrEmpty && checksum.Length == 32)
            {
                return "sha256:" + ToLowerHex(checksum);
            }
        }

        // Fallback for in-memory tests where ChecksumAlgorithm wasn't set to SHA256.
        var encoding = text.Encoding ?? new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
        var preamble = encoding.GetPreamble();
        var body = encoding.GetBytes(text.ToString());
        byte[] bytes;
        if (preamble.Length > 0)
        {
            bytes = new byte[preamble.Length + body.Length];
            Buffer.BlockCopy(preamble, 0, bytes, 0, preamble.Length);
            Buffer.BlockCopy(body, 0, bytes, preamble.Length, body.Length);
        }
        else
        {
            bytes = body;
        }

        using var sha = SHA256.Create();
        var hash = sha.ComputeHash(bytes);
        return "sha256:" + ToLowerHex(hash);
    }

    private static string ToLowerHex(IEnumerable<byte> bytes)
    {
        var sb = new StringBuilder(64);
        foreach (var b in bytes)
        {
            sb.Append(b.ToString("x2"));
        }
        return sb.ToString();
    }

    public static (List<ParsedCanvas> Canvases, List<Diagnostic> Diagnostics) AnalyzeCompilation(
        Compilation compilation,
        string? worktreeRoot)
    {
        var diagnostics = new List<Diagnostic>();
        var canvases = new List<ParsedCanvas>();

        var canvasAttrSym = compilation.GetTypeByMetadataName(ConstructRules.CanvasAttributeMetadataName);
        var sceneAttrSym = compilation.GetTypeByMetadataName(ConstructRules.SceneAttributeMetadataName);
        var themeEnumSym = compilation.GetTypeByMetadataName(ConstructRules.ThemeEnumMetadataName);
        var themesEnumSym = compilation.GetTypeByMetadataName(ConstructRules.ThemesEnumMetadataName);
        var sceneContextSym = compilation.GetTypeByMetadataName(ConstructRules.SceneContextMetadataName);
        var sceneViewSym = compilation.GetTypeByMetadataName(ConstructRules.SceneViewMetadataName);
        var controlSym = compilation.GetTypeByMetadataName(ConstructRules.ControlMetadataName);
        var windowSym = compilation.GetTypeByMetadataName(ConstructRules.WindowMetadataName);

        if (canvasAttrSym is null || sceneAttrSym is null)
        {
            return (canvases, diagnostics);
        }

        var globalSceneIds = new HashSet<string>(StringComparer.Ordinal);

        foreach (var tree in compilation.SyntaxTrees.OrderBy(t => t.FilePath, StringComparer.Ordinal))
        {
            var filePath = tree.FilePath ?? "";
            var isCanvasFile = ConstructRules.IsCanvasFilePath(filePath);
            var root = tree.GetRoot();
            var model = compilation.GetSemanticModel(tree);
            var relativePath = ConstructRules.NormalizeRelativePath(filePath, worktreeRoot);

            var classDecls = root.DescendantNodes().OfType<ClassDeclarationSyntax>().ToList();
            var canvasClassesInFile = new List<(ClassDeclarationSyntax Decl, AttributeSyntax Attr, INamedTypeSymbol Sym)>();

            foreach (var cls in classDecls)
            {
                var clsSym = model.GetDeclaredSymbol(cls);
                if (clsSym is null)
                {
                    continue;
                }

                foreach (var attrList in cls.AttributeLists)
                {
                    foreach (var attr in attrList.Attributes)
                    {
                        var attrCtor = model.GetSymbolInfo(attr).Symbol as IMethodSymbol;
                        if (attrCtor is not null && SymbolEqualityComparer.Default.Equals(attrCtor.ContainingType, canvasAttrSym))
                        {
                            canvasClassesInFile.Add((cls, attr, clsSym));
                        }
                    }
                }
            }

            // Check any [ConstructScene] placed outside a [ConstructCanvas] class or outside *.canvas.cs.
            foreach (var method in root.DescendantNodes().OfType<MethodDeclarationSyntax>())
            {
                AttributeSyntax? sceneAttr = null;
                foreach (var attrList in method.AttributeLists)
                {
                    foreach (var attr in attrList.Attributes)
                    {
                        var attrCtor = model.GetSymbolInfo(attr).Symbol as IMethodSymbol;
                        if (attrCtor is not null && SymbolEqualityComparer.Default.Equals(attrCtor.ContainingType, sceneAttrSym))
                        {
                            sceneAttr = attr;
                            break;
                        }
                    }
                    if (sceneAttr is not null) break;
                }

                if (sceneAttr is null) continue;

                var parentClass = method.Parent as ClassDeclarationSyntax;
                var inCanvasClass = parentClass is not null && canvasClassesInFile.Any(c => ReferenceEquals(c.Decl, parentClass));
                if (!isCanvasFile)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidCanvasContainer,
                        sceneAttr.GetLocation(),
                        "[ConstructScene] must only be declared inside a *.canvas.cs file"));
                }
                else if (!inCanvasClass)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidCanvasContainer,
                        sceneAttr.GetLocation(),
                        "[ConstructScene] must be declared inside a [ConstructCanvas] static partial class"));
                }
            }

            if (canvasClassesInFile.Count == 0)
            {
                if (isCanvasFile)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.CanvasLimitOrStructure,
                        Location.Create(tree, new TextSpan(0, 0)),
                        $"Canvas file '{relativePath}' must declare one [ConstructCanvas] static partial class"));
                }
                continue;
            }

            if (!isCanvasFile)
            {
                foreach (var c in canvasClassesInFile)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidCanvasContainer,
                        c.Attr.GetLocation(),
                        "[ConstructCanvas] must only be declared inside a *.canvas.cs file"));
                }
                continue;
            }

            if (canvasClassesInFile.Count > 1)
            {
                for (var i = 1; i < canvasClassesInFile.Count; i++)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.MultipleCanvasTypes,
                        canvasClassesInFile[i].Attr.GetLocation(),
                        relativePath));
                }
            }

            var (canvasDecl, canvasAttr, canvasSym) = canvasClassesInFile[0];
            var isStatic = canvasDecl.Modifiers.Any(m => m.IsKind(SyntaxKind.StaticKeyword));
            var isPartial = canvasDecl.Modifiers.Any(m => m.IsKind(SyntaxKind.PartialKeyword));
            if (!isStatic || !isPartial)
            {
                diagnostics.Add(Diagnostic.Create(
                    DiagnosticDescriptors.InvalidCanvasContainer,
                    canvasDecl.Identifier.GetLocation(),
                    $"Class '{canvasSym.Name}' decorated with [ConstructCanvas] must be declared 'static partial class'"));
            }

            var canvasTitle = "";
            var defaultDevice = ConstructRules.DefaultDesktopDevice;
            var canvasValid = true;

            var canvasArgs = canvasAttr.ArgumentList?.Arguments ?? default;
            if (canvasArgs.Count == 0 || canvasArgs[0].NameEquals is not null)
            {
                diagnostics.Add(Diagnostic.Create(
                    DiagnosticDescriptors.NonLiteralArgument,
                    canvasAttr.GetLocation(),
                    "[ConstructCanvas] requires a string literal title as its first positional argument"));
                canvasValid = false;
            }
            else if (!TryGetLiteralString(canvasArgs[0].Expression, out canvasTitle) || string.IsNullOrWhiteSpace(canvasTitle))
            {
                diagnostics.Add(Diagnostic.Create(
                    DiagnosticDescriptors.NonLiteralArgument,
                    canvasArgs[0].GetLocation(),
                    "[ConstructCanvas] title must be a non-empty C# string literal"));
                canvasValid = false;
            }

            for (var i = 1; i < canvasArgs.Count; i++)
            {
                var arg = canvasArgs[i];
                var propName = arg.NameEquals?.Name.Identifier.ValueText;
                if (propName == "DefaultDevice")
                {
                    if (!TryGetLiteralString(arg.Expression, out var dev))
                    {
                        diagnostics.Add(Diagnostic.Create(
                            DiagnosticDescriptors.NonLiteralArgument,
                            arg.GetLocation(),
                            "[ConstructCanvas] DefaultDevice must be a C# string literal"));
                        canvasValid = false;
                    }
                    else if (!ConstructRules.DesktopDevices.Contains(dev))
                    {
                        diagnostics.Add(Diagnostic.Create(
                            DiagnosticDescriptors.InvalidDevice,
                            arg.GetLocation(),
                            dev));
                        canvasValid = false;
                    }
                    else
                    {
                        defaultDevice = dev;
                    }
                }
            }

            var parsedCanvas = new ParsedCanvas(
                FilePath: relativePath,
                SourceSha256: ComputeSourceSha256(tree.GetText()),
                Title: canvasTitle,
                DefaultDevice: defaultDevice,
                FullyQualifiedTypeName: canvasSym.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat),
                Location: canvasDecl.Identifier.GetLocation(),
                Scenes: new List<ParsedScene>());

            var expandedFrameKeys = new HashSet<string>(StringComparer.Ordinal);
            var expandedFrameCount = 0;

            foreach (var method in canvasDecl.Members.OfType<MethodDeclarationSyntax>())
            {
                AttributeSyntax? sceneAttr = null;
                foreach (var attrList in method.AttributeLists)
                {
                    foreach (var attr in attrList.Attributes)
                    {
                        var attrCtor = model.GetSymbolInfo(attr).Symbol as IMethodSymbol;
                        if (attrCtor is not null && SymbolEqualityComparer.Default.Equals(attrCtor.ContainingType, sceneAttrSym))
                        {
                            sceneAttr = attr;
                            break;
                        }
                    }
                    if (sceneAttr is not null) break;
                }

                if (sceneAttr is null) continue;

                var methodSym = model.GetDeclaredSymbol(method);
                if (methodSym is null) continue;

                var sceneValid = true;

                // Signature validation (CONSTRUCT009 & CONSTRUCT006)
                if (methodSym.DeclaredAccessibility != Accessibility.Public || !methodSym.IsStatic || methodSym.IsGenericMethod)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidSceneSignature,
                        method.Identifier.GetLocation(),
                        $"Scene method '{methodSym.Name}' must be a non-generic 'public static' method"));
                    sceneValid = false;
                }

                var returnsWindow = IsDerivedFrom(methodSym.ReturnType, windowSym);
                var returnsControl = !returnsWindow && IsDerivedFrom(methodSym.ReturnType, controlSym);
                var returnsSceneView = sceneViewSym is not null && SymbolEqualityComparer.Default.Equals(methodSym.ReturnType, sceneViewSym);

                if (returnsWindow)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.WindowInScene,
                        method.ReturnType.GetLocation(),
                        $"Scene method '{methodSym.Name}' cannot return '{methodSym.ReturnType.Name}' (Window); author scenes as UserControl"));
                    sceneValid = false;
                }
                else if (!returnsControl && !returnsSceneView)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidSceneSignature,
                        method.ReturnType.GetLocation(),
                        $"Scene method '{methodSym.Name}' must return Avalonia.Controls.Control or Construct.Avalonia.ConstructSceneView"));
                    sceneValid = false;
                }

                // Check body for Window instantiation (CONSTRUCT006)
                if (windowSym is not null)
                {
                    foreach (var creation in method.DescendantNodes().OfType<BaseObjectCreationExpressionSyntax>())
                    {
                        var createdType = model.GetTypeInfo(creation).Type;
                        if (IsDerivedFrom(createdType, windowSym))
                        {
                            diagnostics.Add(Diagnostic.Create(
                                DiagnosticDescriptors.WindowInScene,
                                creation.GetLocation(),
                                $"Scene method '{methodSym.Name}' must not instantiate Window type '{createdType?.Name}'"));
                            sceneValid = false;
                        }
                    }
                }

                var takesContext = false;
                if (methodSym.Parameters.Length == 1)
                {
                    if (sceneContextSym is null || !SymbolEqualityComparer.Default.Equals(methodSym.Parameters[0].Type, sceneContextSym))
                    {
                        diagnostics.Add(Diagnostic.Create(
                            DiagnosticDescriptors.InvalidSceneSignature,
                            method.ParameterList.GetLocation(),
                            $"Scene method '{methodSym.Name}' parameter must be Construct.Avalonia.ConstructSceneContext"));
                        sceneValid = false;
                    }
                    else
                    {
                        takesContext = true;
                    }
                }
                else if (methodSym.Parameters.Length > 1)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidSceneSignature,
                        method.ParameterList.GetLocation(),
                        $"Scene method '{methodSym.Name}' must take zero parameters or one ConstructSceneContext parameter"));
                    sceneValid = false;
                }

                // Parse attribute arguments
                var sceneArgs = sceneAttr.ArgumentList?.Arguments ?? default;
                var sceneId = "";
                var section = "";
                var title = "";
                string? device = null;
                string? explicitTheme = null;
                string? explicitThemes = null;

                if (sceneArgs.Count == 0 || sceneArgs[0].NameEquals is not null)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.NonLiteralArgument,
                        sceneAttr.GetLocation(),
                        "[ConstructScene] requires a string literal scene id as its first positional argument"));
                    sceneValid = false;
                }
                else if (!TryGetLiteralString(sceneArgs[0].Expression, out sceneId))
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.NonLiteralArgument,
                        sceneArgs[0].GetLocation(),
                        "[ConstructScene] id must be a C# string literal"));
                    sceneValid = false;
                }
                else if (!ConstructRules.IsValidSceneId(sceneId))
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidSceneId,
                        sceneArgs[0].GetLocation(),
                        sceneId));
                    sceneValid = false;
                }

                for (var i = 1; i < sceneArgs.Count; i++)
                {
                    var arg = sceneArgs[i];
                    var propName = arg.NameEquals?.Name.Identifier.ValueText;
                    switch (propName)
                    {
                        case "Section":
                            if (!TryGetLiteralString(arg.Expression, out section))
                            {
                                diagnostics.Add(Diagnostic.Create(
                                    DiagnosticDescriptors.NonLiteralArgument,
                                    arg.GetLocation(),
                                    "[ConstructScene] Section must be a C# string literal"));
                                sceneValid = false;
                            }
                            break;
                        case "Title":
                            if (!TryGetLiteralString(arg.Expression, out title))
                            {
                                diagnostics.Add(Diagnostic.Create(
                                    DiagnosticDescriptors.NonLiteralArgument,
                                    arg.GetLocation(),
                                    "[ConstructScene] Title must be a C# string literal"));
                                sceneValid = false;
                            }
                            break;
                        case "Device":
                            if (!TryGetLiteralString(arg.Expression, out var dev))
                            {
                                diagnostics.Add(Diagnostic.Create(
                                    DiagnosticDescriptors.NonLiteralArgument,
                                    arg.GetLocation(),
                                    "[ConstructScene] Device must be a C# string literal"));
                                sceneValid = false;
                            }
                            else if (!ConstructRules.DesktopDevices.Contains(dev))
                            {
                                diagnostics.Add(Diagnostic.Create(
                                    DiagnosticDescriptors.InvalidDevice,
                                    arg.GetLocation(),
                                    dev));
                                sceneValid = false;
                            }
                            else
                            {
                                device = dev;
                            }
                            break;
                        case "Theme":
                            if (themeEnumSym is null || !TryGetDirectEnumMember(arg.Expression, model, themeEnumSym, out explicitTheme))
                            {
                                diagnostics.Add(Diagnostic.Create(
                                    DiagnosticDescriptors.NonLiteralArgument,
                                    arg.GetLocation(),
                                    "[ConstructScene] Theme must be a direct ConstructTheme enum member access"));
                                sceneValid = false;
                            }
                            break;
                        case "Themes":
                            if (themesEnumSym is null || !TryGetDirectEnumMember(arg.Expression, model, themesEnumSym, out explicitThemes))
                            {
                                diagnostics.Add(Diagnostic.Create(
                                    DiagnosticDescriptors.NonLiteralArgument,
                                    arg.GetLocation(),
                                    "[ConstructScene] Themes must be a direct ConstructThemes enum member access"));
                                sceneValid = false;
                            }
                            break;
                        default:
                            diagnostics.Add(Diagnostic.Create(
                                DiagnosticDescriptors.NonLiteralArgument,
                                arg.GetLocation(),
                                $"Unsupported [ConstructScene] argument '{propName ?? arg.ToString()}'"));
                            sceneValid = false;
                            break;
                    }
                }

                if (string.IsNullOrWhiteSpace(section) || string.IsNullOrWhiteSpace(title))
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidSceneOptions,
                        sceneAttr.GetLocation(),
                        "[ConstructScene] requires non-empty literal Section and Title properties"));
                    sceneValid = false;
                }

                if (explicitTheme is not null && explicitThemes is not null)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.InvalidSceneOptions,
                        sceneAttr.GetLocation(),
                        "[ConstructScene] cannot specify both Theme and Themes on the same scene"));
                    sceneValid = false;
                }

                var themeMode = "inherit";
                if (explicitThemes is not null)
                {
                    if (explicitThemes == "LightAndDark")
                    {
                        themeMode = "light-and-dark";
                    }
                    else
                    {
                        diagnostics.Add(Diagnostic.Create(
                            DiagnosticDescriptors.InvalidSceneOptions,
                            sceneAttr.GetLocation(),
                            "[ConstructScene] Themes must be ConstructThemes.LightAndDark"));
                        sceneValid = false;
                    }
                }
                else if (explicitTheme is not null)
                {
                    themeMode = explicitTheme switch
                    {
                        "Inherit" => "inherit",
                        "Light" => "light",
                        "Dark" => "dark",
                        _ => "inherit",
                    };
                }

                if (!string.IsNullOrEmpty(sceneId) && !globalSceneIds.Add(sceneId))
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.DuplicateIdentity,
                        sceneAttr.GetLocation(),
                        $"Duplicate Construct scene id '{sceneId}'"));
                    sceneValid = false;
                }

                var expandedTitles = themeMode == "light-and-dark"
                    ? new[] { $"{title} · Light", $"{title} · Dark" }
                    : new[] { title };
                foreach (var expandedTitle in expandedTitles)
                {
                    expandedFrameCount++;
                    var frameKey = $"{section}\0{expandedTitle}";
                    if (!expandedFrameKeys.Add(frameKey))
                    {
                        diagnostics.Add(Diagnostic.Create(
                            DiagnosticDescriptors.DuplicateIdentity,
                            sceneAttr.GetLocation(),
                            $"Duplicate expanded Canvas frame '{section} / {expandedTitle}'"));
                        sceneValid = false;
                    }
                }

                if (expandedFrameCount > ConstructRules.MaxExpandedFrames)
                {
                    diagnostics.Add(Diagnostic.Create(
                        DiagnosticDescriptors.CanvasLimitOrStructure,
                        sceneAttr.GetLocation(),
                        $"Canvas '{relativePath}' exceeds {ConstructRules.MaxExpandedFrames} expanded frames"));
                    sceneValid = false;
                }

                if (sceneValid && canvasValid)
                {
                    var lineSpan = method.GetLocation().GetLineSpan();
                    parsedCanvas.Scenes.Add(new ParsedScene(
                        Id: sceneId,
                        Section: section,
                        Title: title,
                        Device: device ?? defaultDevice,
                        ThemeMode: themeMode,
                        Line: lineSpan.StartLinePosition.Line + 1,
                        Column: lineSpan.StartLinePosition.Character + 1,
                        FullyQualifiedTypeName: canvasSym.ToDisplayString(SymbolDisplayFormat.FullyQualifiedFormat),
                        MethodName: methodSym.Name,
                        TakesContext: takesContext,
                        ReturnsSceneView: returnsSceneView,
                        Location: method.Identifier.GetLocation()));
                }
            }

            if (canvasValid)
            {
                canvases.Add(parsedCanvas);
            }
        }

        return (canvases, diagnostics);
    }
}
