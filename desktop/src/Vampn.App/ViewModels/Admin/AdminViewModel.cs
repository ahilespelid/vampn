using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

/// <summary>Строка журнала ответов: что делали, когда и что ответил сервер.</summary>
public sealed partial class AdminLogEntry : ObservableObject
{
    public AdminLogEntry(string title, string text, bool error)
    {
        Time = DateTime.Now.ToString("HH:mm:ss");
        Title = title;
        Text = text;
        IsError = error;
    }

    public string Time { get; }

    public string Title { get; }

    public string Text { get; }

    public bool IsError { get; }

    public bool HasText => Text.Length > 0;

    [RelayCommand]
    private async Task Open() => await Dialogs.ShowTextAsync(Title, Text);
}

/// <summary>
/// Админка суперадмина: люди и ключи, ячейки, аварийный сервер, кабинеты хостинга, оплаты, голоса и журнал заданий.
/// Всё через тот же API, что у мобильного приложения; каждое действие пишет ответ сервера в журнал внизу страницы.
/// </summary>
public sealed partial class AdminViewModel : ObservableObject
{
    public AdminViewModel(AppController c)
    {
        C = c;
        Users = new AdminUsersViewModel(this);
        Cells = new AdminCellsViewModel(this);
        Emergency = new AdminEmergencyViewModel(this);
        Accounts = new AdminAccountsViewModel(this);
        Payments = new AdminPaymentsViewModel(this);
        Journal = new AdminJournalViewModel(this);
        _tab = Users;
    }

    public AppController C { get; }

    public VampnApi Api => C.Api;

    public AdminUsersViewModel Users { get; }

    public AdminCellsViewModel Cells { get; }

    public AdminEmergencyViewModel Emergency { get; }

    public AdminAccountsViewModel Accounts { get; }

    public AdminPaymentsViewModel Payments { get; }

    public AdminJournalViewModel Journal { get; }

    public ObservableCollection<AdminLogEntry> Log { get; } = new();

    /// <summary>Что сейчас выполняется на сервере (команды vampn идут до нескольких минут).</summary>
    public ObservableCollection<string> Running { get; } = new();

    [ObservableProperty]
    private bool _isRunning;

    [ObservableProperty]
    private string _runningText = "";

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsUsers), nameof(IsCells), nameof(IsEmergency), nameof(IsAccounts), nameof(IsPayments), nameof(IsJournal))]
    private ObservableObject _tab;

    public bool IsUsers => Tab == Users;

    public bool IsCells => Tab == Cells;

    public bool IsEmergency => Tab == Emergency;

    public bool IsAccounts => Tab == Accounts;

    public bool IsPayments => Tab == Payments;

    public bool IsJournal => Tab == Journal;

    public bool HasLog => Log.Count > 0;

    /// <summary>Списки ячеек нужны в нескольких вкладках (выбор ячейки для ключа и переноса).</summary>
    public List<AdminCell> KnownCells { get; set; } = new();

    [RelayCommand]
    private async Task Go(string tab)
    {
        Tab = tab switch
        {
            "cells" => Cells,
            "emergency" => Emergency,
            "accounts" => Accounts,
            "payments" => Payments,
            "journal" => Journal,
            _ => Users,
        };
        await RefreshTabAsync(onlyFirstTime: true);
    }

    /// <summary>Открыли страницу админа: подгрузить открытую вкладку, если ещё не грузили.</summary>
    public Task OpenAsync() => RefreshTabAsync(onlyFirstTime: true);

    private Task RefreshTabAsync(bool onlyFirstTime) => Tab switch
    {
        AdminUsersViewModel u when !onlyFirstTime || !u.Loaded => u.LoadAsync(),
        AdminCellsViewModel c when !onlyFirstTime || !c.Loaded => c.LoadAsync(),
        AdminEmergencyViewModel e when !onlyFirstTime || !e.Loaded => e.LoadAsync(),
        AdminAccountsViewModel a when !onlyFirstTime || !a.Loaded => a.LoadAsync(),
        AdminPaymentsViewModel p when !onlyFirstTime || !p.Loaded => p.LoadAsync(),
        AdminJournalViewModel j when !onlyFirstTime || !j.Loaded => j.LoadAsync(),
        _ => Task.CompletedTask,
    };

    [RelayCommand]
    private void ClearLog()
    {
        Log.Clear();
        OnPropertyChanged(nameof(HasLog));
    }

    public void Write(string title, string text, bool error = false)
    {
        Log.Insert(0, new AdminLogEntry(title, text.Trim(), error));
        while (Log.Count > 60)
        {
            Log.RemoveAt(Log.Count - 1);
        }
        OnPropertyChanged(nameof(HasLog));
    }

    /// <summary>
    /// Выполнить действие на сервере: пока идёт - строка «выполняется», потом ответ в журнал.
    /// describe - что писать в журнал при успехе (null - ничего). Ошибка - в журнал красным, результат default.
    /// </summary>
    public async Task<(bool Ok, T? Value)> RunAsync<T>(string title, Func<CancellationToken, Task<T>> action, Func<T, string?>? describe = null)
    {
        Running.Add(title);
        UpdateRunning();
        try
        {
            var value = await action(CancellationToken.None);
            var text = describe?.Invoke(value);
            if (text is not null)
            {
                Write(title, text.Length > 0 ? text : "готово");
            }
            return (true, value);
        }
        catch (ApiException e)
        {
            Write(title, e.Message, error: true);
            if (e.Unauthorized)
            {
                C.LastError = "Вход устарел: войдите в аккаунт заново на странице «Ключи».";
            }
            return (false, default);
        }
        catch (Exception e) when (e is InvalidOperationException or IOException or HttpRequestException)
        {
            Write(title, e.Message, error: true);
            return (false, default);
        }
        finally
        {
            Running.Remove(title);
            UpdateRunning();
        }
    }

    /// <summary>Действие с ответом-текстом vampn: ответ целиком в журнал.</summary>
    public Task<(bool Ok, CommandResult? Value)> RunCommandAsync(string title, Func<CancellationToken, Task<CommandResult>> action) =>
        RunAsync(title, action, r => r.Output.Length > 0 ? r.Output : (r.Ok ? "готово" : "vampn вернул ошибку"));

    private void UpdateRunning()
    {
        IsRunning = Running.Count > 0;
        RunningText = Running.Count switch
        {
            0 => "",
            1 => "выполняется: " + Running[0],
            _ => $"выполняется {Running.Count}: " + string.Join(" · ", Running),
        };
    }

    /// <summary>Выбор ячейки в формах: известные ячейки с адресом и числом людей.</summary>
    public List<KeyValuePair<string, string>> CellChoices(bool withAuto, bool withNone = false)
    {
        var list = new List<KeyValuePair<string, string>>();
        if (withAuto)
        {
            list.Add(new("0", "самая свободная готовая ячейка"));
        }
        foreach (var c in KnownCells.OrderBy(c => c.Cell))
        {
            list.Add(new(c.Cell.ToString(), $"ячейка {c.Cell} · {c.Ip ?? "без адреса"} · людей {c.Users} · {c.State}"));
        }
        if (withNone)
        {
            list.Add(new("", "без ячейки: только запись в базе"));
        }
        return list;
    }

    /// <summary>Подгрузить ячейки для форм, если их ещё нет.</summary>
    public async Task EnsureCellsAsync()
    {
        if (KnownCells.Count > 0)
        {
            return;
        }
        var (ok, cells) = await RunAsync("список ячеек", ct => Api.AdminCellsAsync(ct));
        if (ok && cells is not null)
        {
            KnownCells = cells;
        }
    }
}
