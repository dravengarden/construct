using System;
using System.Collections.Immutable;
using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Diagnostics;
using Microsoft.CodeAnalysis.Text;

namespace Construct.Avalonia.Analyzers;

[DiagnosticAnalyzer(LanguageNames.CSharp)]
public sealed class ConstructCanvasAnalyzer : DiagnosticAnalyzer
{
    private static readonly Regex ReflectionBindingRegex = new(
        @"\bReflectionBinding\b",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex CompileBindingsFalseRegex = new(
        @"x:CompileBindings\s*=\s*[""']False[""']",
        RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics => ImmutableArray.Create(
        DiagnosticDescriptors.NonLiteralArgument,
        DiagnosticDescriptors.InvalidSceneId,
        DiagnosticDescriptors.InvalidCanvasContainer,
        DiagnosticDescriptors.MultipleCanvasTypes,
        DiagnosticDescriptors.DuplicateIdentity,
        DiagnosticDescriptors.WindowInScene,
        DiagnosticDescriptors.InvalidDevice,
        DiagnosticDescriptors.InvalidSceneOptions,
        DiagnosticDescriptors.InvalidSceneSignature,
        DiagnosticDescriptors.CanvasLimitOrStructure,
        DiagnosticDescriptors.UncompiledXamlBinding,
        DiagnosticDescriptors.AmbientNondeterminism);

    public override void Initialize(AnalysisContext context)
    {
        context.ConfigureGeneratedCodeAnalysis(GeneratedCodeAnalysisFlags.None);
        context.EnableConcurrentExecution();

        context.RegisterCompilationAction(AnalyzeCompilation);
        context.RegisterAdditionalFileAction(AnalyzeXamlAdditionalFile);
        context.RegisterSyntaxNodeAction(AnalyzeAmbientMemberAccess, SyntaxKind.SimpleMemberAccessExpression);
        context.RegisterSyntaxNodeAction(AnalyzeAmbientRandomCreation, SyntaxKind.ObjectCreationExpression, SyntaxKind.ImplicitObjectCreationExpression);
    }

    private static void AnalyzeCompilation(CompilationAnalysisContext context)
    {
        context.Options.AnalyzerConfigOptionsProvider.GlobalOptions.TryGetValue(
            "build_property.ConstructWorktreeRoot",
            out var worktreeRoot);
        var (_, diagnostics) = AttributeParser.AnalyzeCompilation(context.Compilation, worktreeRoot);
        foreach (var diag in diagnostics)
        {
            context.ReportDiagnostic(diag);
        }
    }

    private static void AnalyzeXamlAdditionalFile(AdditionalFileAnalysisContext context)
    {
        var path = context.AdditionalFile.Path;
        if (string.IsNullOrEmpty(path) || !path.EndsWith(".axaml", StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        var text = context.AdditionalFile.GetText(context.CancellationToken);
        if (text is null)
        {
            return;
        }

        var content = text.ToString();
        foreach (Match match in ReflectionBindingRegex.Matches(content))
        {
            var span = new TextSpan(match.Index, match.Length);
            var lineSpan = text.Lines.GetLinePositionSpan(span);
            context.ReportDiagnostic(Diagnostic.Create(
                DiagnosticDescriptors.UncompiledXamlBinding,
                Location.Create(path, span, lineSpan),
                "ReflectionBinding is forbidden; use compiled {Binding ...} with x:DataType (rule A2)"));
        }

        foreach (Match match in CompileBindingsFalseRegex.Matches(content))
        {
            var span = new TextSpan(match.Index, match.Length);
            var lineSpan = text.Lines.GetLinePositionSpan(span);
            context.ReportDiagnostic(Diagnostic.Create(
                DiagnosticDescriptors.UncompiledXamlBinding,
                Location.Create(path, span, lineSpan),
                "x:CompileBindings=\"False\" is forbidden; keep compiled bindings enabled (rule A2)"));
        }
    }

    private static void AnalyzeAmbientMemberAccess(SyntaxNodeAnalysisContext context)
    {
        if (!ConstructRules.IsCanvasFilePath(context.Node.SyntaxTree.FilePath))
        {
            return;
        }

        var memberAccess = (MemberAccessExpressionSyntax)context.Node;
        var symbol = context.SemanticModel.GetSymbolInfo(memberAccess, context.CancellationToken).Symbol;
        if (symbol is not IPropertySymbol prop || !prop.IsStatic)
        {
            return;
        }

        var containing = prop.ContainingType?.ToDisplayString();
        if ((containing == "System.DateTime" && (prop.Name == "Now" || prop.Name == "UtcNow")) ||
            (containing == "System.DateTimeOffset" && (prop.Name == "Now" || prop.Name == "UtcNow")) ||
            (containing == "System.Random" && prop.Name == "Shared"))
        {
            context.ReportDiagnostic(Diagnostic.Create(
                DiagnosticDescriptors.AmbientNondeterminism,
                memberAccess.GetLocation(),
                $"{prop.ContainingType!.Name}.{prop.Name}"));
        }
    }

    private static void AnalyzeAmbientRandomCreation(SyntaxNodeAnalysisContext context)
    {
        if (!ConstructRules.IsCanvasFilePath(context.Node.SyntaxTree.FilePath))
        {
            return;
        }

        var creation = (BaseObjectCreationExpressionSyntax)context.Node;
        var symbol = context.SemanticModel.GetSymbolInfo(creation, context.CancellationToken).Symbol as IMethodSymbol;
        if (symbol is null || symbol.MethodKind != MethodKind.Constructor)
        {
            return;
        }

        if (symbol.ContainingType?.ToDisplayString() == "System.Random" && symbol.Parameters.Length == 0)
        {
            context.ReportDiagnostic(Diagnostic.Create(
                DiagnosticDescriptors.AmbientNondeterminism,
                creation.GetLocation(),
                "new Random()"));
        }
    }
}
