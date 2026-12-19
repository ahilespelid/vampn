using System.Collections.ObjectModel;
using System.Text.RegularExpressions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

public sealed partial class AccountRow : ObservableObject
{
    private readonly AdminAccountsViewModel _owner;

    public AccountRow(AdminAccountsViewModel owner, HostingAccount a)
    {
        _owner = owner;
        Account = a;
    }

    public HostingAccount Account { get; }

    public string Name => Account.Name;

    public string Provider => Account.Provider ?? "Timeweb";

    public bool IsDefault => Account.Default;

    public bool Reserved => Account.Name is "main" or "spare";

    public string Info
    {
        get
        {
            var status = Account.Status switch
            {
                "ok" => "работает",
                "denied" => "ключ не принят",
                "none" => "нет ключа",
                _ => Account.Status,
            };
            var parts = new List<string> { status };
            if (Account.Message is { Length: > 0 } m && m != status)
            {
                parts.Add(m);
            }
            if (Account.Balance is not null)
            {
                parts.Add("баланс " + AdminFormat.Money(Account.Balance, Account.Currency));
            }
            return string.Join(" · ", parts);
        }
    }

    [RelayCommand]
    private Task MakeDefault() => _owner.MakeDefaultAsync(this);

    [RelayCommand]
    private Task Delete() => _owner.DeleteAsync(this);
}

/// <summary>Кабинеты хостинга (Timeweb, OneDash), откуда vampn арендует серверы. Ключ API вводит суперадмин, обратно он не показывается.</summary>
public sealed partial class AdminAccountsViewModel : ObservableObject
{
    private readonly AdminViewModel _a;

    public AdminAccountsViewModel(AdminViewModel a) => _a = a;

    public bool Loaded { get; private set; }

    public ObservableCollection<AccountRow> Accounts { get; } = new();

    [ObservableProperty]
    private string _newName = "";

    [ObservableProperty]
    private string _newToken = "";

    [RelayCommand]
    public async Task LoadAsync()
    {
        var (ok, list) = await _a.RunAsync("кабинеты хостинга", ct => _a.Api.AdminAccountsAsync(ct));
        if (!ok || list is null)
        {
            return;
        }
        Loaded = true;
        Accounts.Clear();
        foreach (var x in list)
        {
            Accounts.Add(new AccountRow(this, x));
        }
    }

    [RelayCommand]
    private async Task Add()
    {
        var name = NewName.Trim();
        if (!Regex.IsMatch(name, "^[a-z0-9_-]{1,24}$") || name is "main" or "spare")
        {
            _a.Write("новый кабинет", "Имя кабинета: латиница в нижнем регистре, цифры, _ и -, до 24 знаков; main и spare заняты.", error: true);
            return;
        }
        if (NewToken.Trim().Length < 16)
        {
            _a.Write("новый кабинет", "Вставьте ключ API хостинга (Timeweb или OneDash) целиком.", error: true);
            return;
        }
        var token = NewToken.Trim();
        var (ok, _) = await _a.RunCommandAsync("новый кабинет " + name, ct => _a.Api.AdminAccountAddAsync(name, token, ct));
        NewToken = "";
        if (ok)
        {
            NewName = "";
            await LoadAsync();
        }
    }

    public async Task MakeDefaultAsync(AccountRow row)
    {
        await _a.RunCommandAsync("кабинет по умолчанию: " + row.Name, ct => _a.Api.AdminAccountDefaultAsync(row.Name, ct));
        await LoadAsync();
    }

    public async Task DeleteAsync(AccountRow row)
    {
        if (await Dialogs.ConfirmAsync("Убрать кабинет?", $"Кабинет «{row.Name}» уйдёт из vampn вместе с его ключом API. Серверы у хостинга не удаляются."))
        {
            await _a.RunCommandAsync("убрать кабинет " + row.Name, ct => _a.Api.AdminAccountDeleteAsync(row.Name, ct));
            await LoadAsync();
        }
    }
}
