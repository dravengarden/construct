using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using ConstructConformance.Domain;
using ConstructConformance.Services;

namespace ConstructConformance.ViewModels;

// #region thin-viewmodel
public sealed partial class ConnectViewModel(
    ConnectState initialState,
    IConnector connector,
    string initialAddress = "") : ObservableObject
{
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(StatusText))]
    [NotifyPropertyChangedFor(nameof(IsError))]
    private ConnectState _state = initialState;

    [ObservableProperty]
    private string _address = initialAddress;

    public string StatusText => ConnectLogic.StatusText(State);

    public bool IsError => State is ConnectState.Failed;

    [RelayCommand]
    private async Task ConnectAsync(CancellationToken cancellationToken)
    {
        State = new ConnectState.Connecting();
        State = await connector.ConnectAsync(Address, cancellationToken);
    }
}
// #endregion thin-viewmodel
