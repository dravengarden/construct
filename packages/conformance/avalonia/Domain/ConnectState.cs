using System.Diagnostics;
using Construct.Avalonia;

namespace ConstructConformance.Domain;

// #region closed-state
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
// #endregion closed-state
