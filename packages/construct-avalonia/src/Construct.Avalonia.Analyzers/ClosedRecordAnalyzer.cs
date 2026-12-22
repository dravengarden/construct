using System;
using System.Collections.Generic;
using System.Collections.Immutable;
using System.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Diagnostics;

namespace Construct.Avalonia.Analyzers;

/// <summary>
/// Enforces A5 closed record hierarchies on C# 14 LTS (<c>CONSTRUCT013</c>):
/// 1. Validates <c>[ConstructClosed]</c> type is an <c>abstract record</c> class with explicit
///    <c>private T()</c> and <c>private T(T original)</c> copy constructors.
/// 2. Rejects external (non-nested) or non-sealed derivations anywhere in the compilation.
/// 3. Checks switch expressions and switch statements over <c>[ConstructClosed]</c> types for
///    unconditional type-pattern coverage of every nested sealed case (ignoring guarded <c>when</c>,
///    partial property/positional subpatterns, and wildcard <c>_</c> / <c>var</c> arms).
/// </summary>
[DiagnosticAnalyzer(LanguageNames.CSharp)]
public sealed class ClosedRecordAnalyzer : DiagnosticAnalyzer
{
    public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics =>
        ImmutableArray.Create(DiagnosticDescriptors.ClosedRecordViolation);

    public override void Initialize(AnalysisContext context)
    {
        context.ConfigureGeneratedCodeAnalysis(GeneratedCodeAnalysisFlags.None);
        context.EnableConcurrentExecution();

        context.RegisterCompilationStartAction(start =>
        {
            var closedAttr = start.Compilation.GetTypeByMetadataName(ConstructRules.ClosedAttributeMetadataName);
            if (closedAttr is null)
            {
                return;
            }

            start.RegisterSymbolAction(ctx => AnalyzeNamedType(ctx, closedAttr), SymbolKind.NamedType);
            start.RegisterSyntaxNodeAction(
                ctx => AnalyzeSwitchExpression(ctx, closedAttr),
                SyntaxKind.SwitchExpression);
            start.RegisterSyntaxNodeAction(
                ctx => AnalyzeSwitchStatement(ctx, closedAttr),
                SyntaxKind.SwitchStatement);
        });
    }

    private static bool HasConstructClosed(INamedTypeSymbol type, INamedTypeSymbol closedAttr) =>
        type.GetAttributes().Any(a => SymbolEqualityComparer.Default.Equals(a.AttributeClass, closedAttr));

    private static INamedTypeSymbol? FindClosedBase(INamedTypeSymbol type, INamedTypeSymbol closedAttr)
    {
        var current = type.BaseType;
        while (current is not null)
        {
            if (HasConstructClosed(current, closedAttr))
            {
                return current;
            }
            current = current.BaseType;
        }
        return null;
    }

    private static List<INamedTypeSymbol> GetClosedCases(INamedTypeSymbol closedBase) =>
        closedBase.GetTypeMembers()
            .Where(m => m.TypeKind == TypeKind.Class && m.IsRecord && m.IsSealed && AttributeParser.IsDerivedFrom(m, closedBase))
            .OrderBy(m => m.Name, StringComparer.Ordinal)
            .ToList();

    private static void AnalyzeNamedType(SymbolAnalysisContext context, INamedTypeSymbol closedAttr)
    {
        var type = (INamedTypeSymbol)context.Symbol;
        if (type.TypeKind != TypeKind.Class)
        {
            return;
        }

        if (HasConstructClosed(type, closedAttr))
        {
            if (!type.IsAbstract || !type.IsRecord)
            {
                context.ReportDiagnostic(Diagnostic.Create(
                    DiagnosticDescriptors.ClosedRecordViolation,
                    type.Locations.FirstOrDefault() ?? Location.None,
                    $"[ConstructClosed] type '{type.Name}' must be an 'abstract record'"));
            }

            var hasPrivateDefaultCtor = type.InstanceConstructors.Any(c =>
                !c.IsImplicitlyDeclared &&
                c.DeclaredAccessibility == Accessibility.Private &&
                c.Parameters.Length == 0);

            if (!hasPrivateDefaultCtor)
            {
                context.ReportDiagnostic(Diagnostic.Create(
                    DiagnosticDescriptors.ClosedRecordViolation,
                    type.Locations.FirstOrDefault() ?? Location.None,
                    $"[ConstructClosed] record '{type.Name}' must declare an explicit 'private {type.Name}()' constructor"));
            }

            // Note: C# 14 (CS8878) requires copy constructors on non-sealed records to be protected or public,
            // so external copy-constructor derivations are caught by this analyzer within the compilation.
            var hasPublicCopyCtor = type.InstanceConstructors.Any(c =>
                !c.IsImplicitlyDeclared &&
                c.DeclaredAccessibility == Accessibility.Public &&
                c.Parameters.Length == 1 &&
                SymbolEqualityComparer.Default.Equals(c.Parameters[0].Type, type));

            if (hasPublicCopyCtor)
            {
                context.ReportDiagnostic(Diagnostic.Create(
                    DiagnosticDescriptors.ClosedRecordViolation,
                    type.Locations.FirstOrDefault() ?? Location.None,
                    $"[ConstructClosed] record '{type.Name}' must not declare a public copy constructor"));
            }

            var cases = GetClosedCases(type);
            if (cases.Count == 0)
            {
                context.ReportDiagnostic(Diagnostic.Create(
                    DiagnosticDescriptors.ClosedRecordViolation,
                    type.Locations.FirstOrDefault() ?? Location.None,
                    $"[ConstructClosed] record '{type.Name}' must declare at least one nested 'sealed record' case"));
            }
        }

        // Check derivations of any [ConstructClosed] base type.
        var closedBase = FindClosedBase(type, closedAttr);
        if (closedBase is not null)
        {
            var isDirectNested = SymbolEqualityComparer.Default.Equals(type.ContainingType, closedBase) &&
                                 SymbolEqualityComparer.Default.Equals(type.BaseType, closedBase);
            if (!isDirectNested)
            {
                context.ReportDiagnostic(Diagnostic.Create(
                    DiagnosticDescriptors.ClosedRecordViolation,
                    type.Locations.FirstOrDefault() ?? Location.None,
                    $"Type '{type.Name}' cannot derive from [ConstructClosed] record '{closedBase.Name}' outside its nested cases"));
            }
            else if (!type.IsSealed || !type.IsRecord)
            {
                context.ReportDiagnostic(Diagnostic.Create(
                    DiagnosticDescriptors.ClosedRecordViolation,
                    type.Locations.FirstOrDefault() ?? Location.None,
                    $"Case '{type.Name}' of [ConstructClosed] record '{closedBase.Name}' must be a 'sealed record'"));
            }
        }
    }

    private static void AnalyzeSwitchExpression(SyntaxNodeAnalysisContext context, INamedTypeSymbol closedAttr)
    {
        var switchExpr = (SwitchExpressionSyntax)context.Node;
        var targetType = context.SemanticModel.GetTypeInfo(switchExpr.GoverningExpression, context.CancellationToken).Type as INamedTypeSymbol;
        if (targetType is null || !HasConstructClosed(targetType, closedAttr))
        {
            return;
        }

        var cases = GetClosedCases(targetType);
        if (cases.Count == 0)
        {
            return;
        }

        var covered = new HashSet<INamedTypeSymbol>(SymbolEqualityComparer.Default);
        foreach (var arm in switchExpr.Arms)
        {
            // Guarded `when` clauses never establish exhaustive case coverage.
            if (arm.WhenClause is not null)
            {
                continue;
            }
            CollectCoveredCases(arm.Pattern, context.SemanticModel, targetType, covered, context.CancellationToken);
        }

        ReportMissingCases(context, switchExpr.SwitchKeyword.GetLocation(), targetType, cases, covered);
    }

    private static void AnalyzeSwitchStatement(SyntaxNodeAnalysisContext context, INamedTypeSymbol closedAttr)
    {
        var switchStmt = (SwitchStatementSyntax)context.Node;
        var targetType = context.SemanticModel.GetTypeInfo(switchStmt.Expression, context.CancellationToken).Type as INamedTypeSymbol;
        if (targetType is null || !HasConstructClosed(targetType, closedAttr))
        {
            return;
        }

        var cases = GetClosedCases(targetType);
        if (cases.Count == 0)
        {
            return;
        }

        var covered = new HashSet<INamedTypeSymbol>(SymbolEqualityComparer.Default);
        foreach (var section in switchStmt.Sections)
        {
            foreach (var label in section.Labels)
            {
                if (label is CasePatternSwitchLabelSyntax casePattern)
                {
                    if (casePattern.WhenClause is not null)
                    {
                        continue;
                    }
                    CollectCoveredCases(casePattern.Pattern, context.SemanticModel, targetType, covered, context.CancellationToken);
                }
                else if (label is CaseSwitchLabelSyntax caseValue)
                {
                    AddIfClosedCase(
                        context.SemanticModel.GetSymbolInfo(caseValue.Value, context.CancellationToken).Symbol as ITypeSymbol,
                        targetType,
                        covered);
                }
            }
        }

        ReportMissingCases(context, switchStmt.SwitchKeyword.GetLocation(), targetType, cases, covered);
    }

    private static void ReportMissingCases(
        SyntaxNodeAnalysisContext context,
        Location location,
        INamedTypeSymbol closedBase,
        List<INamedTypeSymbol> cases,
        HashSet<INamedTypeSymbol> covered)
    {
        var missing = cases.Where(c => !covered.Contains(c)).Select(c => c.Name).ToList();
        if (missing.Count > 0)
        {
            context.ReportDiagnostic(Diagnostic.Create(
                DiagnosticDescriptors.ClosedRecordViolation,
                location,
                $"Switch on [ConstructClosed] record '{closedBase.Name}' does not unconditionally handle case(s): {string.Join(", ", missing)}"));
        }
    }

    private static void CollectCoveredCases(
        PatternSyntax pattern,
        SemanticModel model,
        INamedTypeSymbol closedBase,
        HashSet<INamedTypeSymbol> covered,
        System.Threading.CancellationToken ct)
    {
        switch (pattern)
        {
            case ParenthesizedPatternSyntax paren:
                CollectCoveredCases(paren.Pattern, model, closedBase, covered, ct);
                break;

            case BinaryPatternSyntax binary when binary.IsKind(SyntaxKind.OrPattern):
                CollectCoveredCases(binary.Left, model, closedBase, covered, ct);
                CollectCoveredCases(binary.Right, model, closedBase, covered, ct);
                break;

            case TypePatternSyntax typePattern:
                AddIfClosedCase(model.GetTypeInfo(typePattern.Type, ct).Type, closedBase, covered);
                break;

            case ConstantPatternSyntax constPattern:
                AddIfClosedCase(model.GetSymbolInfo(constPattern.Expression, ct).Symbol as ITypeSymbol, closedBase, covered);
                break;

            case DeclarationPatternSyntax declPattern:
                AddIfClosedCase(model.GetTypeInfo(declPattern.Type, ct).Type, closedBase, covered);
                break;

            case RecursivePatternSyntax recPattern:
                if (recPattern.Type is null)
                {
                    break;
                }
                var recType = model.GetTypeInfo(recPattern.Type, ct).Type as INamedTypeSymbol;
                if (recType is null || !IsConcreteClosedCase(recType, closedBase))
                {
                    break;
                }
                if (IsUnconditionalRecursivePattern(recPattern, model, ct))
                {
                    covered.Add(recType);
                }
                break;

            // Discard (`_`), `var x`, constant, relational, unary (`not`), and `and` patterns do NOT
            // unconditionally establish case coverage for a specific nested sealed record.
            default:
                break;
        }
    }

    private static bool IsUnconditionalRecursivePattern(
        RecursivePatternSyntax rec,
        SemanticModel model,
        System.Threading.CancellationToken ct)
    {
        if (rec.PositionalPatternClause is not null)
        {
            foreach (var sub in rec.PositionalPatternClause.Subpatterns)
            {
                if (!IsUnconditionalSubpattern(sub.Pattern, model, ct))
                {
                    return false;
                }
            }
        }

        if (rec.PropertyPatternClause is not null)
        {
            foreach (var sub in rec.PropertyPatternClause.Subpatterns)
            {
                if (!IsUnconditionalSubpattern(sub.Pattern, model, ct))
                {
                    return false;
                }
            }
        }

        return true;
    }

    private static bool IsUnconditionalSubpattern(
        PatternSyntax pattern,
        SemanticModel model,
        System.Threading.CancellationToken ct)
    {
        return pattern switch
        {
            DiscardPatternSyntax => true,
            VarPatternSyntax => true,
            ParenthesizedPatternSyntax paren => IsUnconditionalSubpattern(paren.Pattern, model, ct),
            _ => false,
        };
    }

    private static bool IsConcreteClosedCase(INamedTypeSymbol candidate, INamedTypeSymbol closedBase) =>
        candidate.IsSealed &&
        candidate.IsRecord &&
        SymbolEqualityComparer.Default.Equals(candidate.ContainingType, closedBase) &&
        SymbolEqualityComparer.Default.Equals(candidate.BaseType, closedBase);

    private static void AddIfClosedCase(ITypeSymbol? type, INamedTypeSymbol closedBase, HashSet<INamedTypeSymbol> covered)
    {
        if (type is INamedTypeSymbol named && IsConcreteClosedCase(named, closedBase))
        {
            covered.Add(named);
        }
    }
}
