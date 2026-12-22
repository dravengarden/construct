using Construct.Avalonia;
using ConstructConformance.Domain;

namespace ConstructConformance.Services;

// #region boundary-injection
public interface IConnector
{
    Task<ConnectState> ConnectAsync(string address, CancellationToken cancellationToken);
}

public sealed class FakeConnector(DateTimeOffset now, Func<string, ConnectState>? respond = null) : IConnector
{
    public DateTimeOffset CreatedAt { get; } = now;

    public Task<ConnectState> ConnectAsync(string address, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var result = respond?.Invoke(address) ?? ConnectLogic.ValidateAddress(address);
        return Task.FromResult(result);
    }

    public static FakeConnector FromContext(ConstructSceneContext ctx, Func<string, ConnectState>? respond = null) =>
        new(ctx.Now, respond);
}
// #endregion boundary-injection
