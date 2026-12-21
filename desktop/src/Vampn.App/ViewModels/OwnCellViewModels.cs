using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels;

/// <summary>Своя ячейка человека: его сервер в системе vampn - состояние, пул, свои ключи (до 30), убрать.</summary>
public sealed partial class OwnCellRow : ObservableObject
{
    private readonly AppController _c;
    private readonly Func<Task> _reload;
    private readonly OwnCell _cell;

    public OwnCellRow(AppController c, OwnCell cell, Func<Task> reload)
    {
        _c = c;
        _cell = cell;
        _reload = reload;
    }

    internal static string When(long unix) => DateTimeOffset.FromUnixTimeSeconds(unix).ToLocalTime().ToString("dd.MM HH:mm");

    public int Cell => _cell.Cell;

    public string Title => $"Ячейка {_cell.Cell} · {_cell.Ip}";

    public string Sub => _cell.Hoster is { Length: > 0 } h ? h : "";

    public string StateText
    {
        get
        {
            var parts = new List<string>();
            if (_cell.Pool)
            {
                parts.Add("в общем пуле: через неё ходят и другие люди vampn");
            }
            else if (_cell.NoPool is { Length: > 0 } why)
            {
                parts.Add("только для вас: " + why);
            }
            else if (_cell.PoolAt is { } at)
            {
                parts.Add($"пока только для вас; в общий пул - {When(at)}, если до этого не будет обрывов");
            }
            else
            {
                parts.Add("только для вас");
            }
            if (_cell.FailsMin > 0)
            {
                parts.Add($"нет связи {_cell.FailsMin} мин");
            }
            if (_cell.DisqualifyAt is { } dq)
            {
                parts.Add($"если связь не вернётся, {When(dq)} ячейка будет убрана из системы, её ключи перестанут работать");
            }
            return string.Join(" · ", parts);
        }
    }

    public bool Warning => _cell.FailsMin > 0 || _cell.DisqualifyAt is not null;

    public string KeysText => $"своих ключей {_cell.Keys} из {_cell.KeysMax}";

    public bool CanAddKey => _cell.Keys < _cell.KeysMax;

    /// <summary>Свой ключ этой ячейки: в счёт трёх обычных не идёт, придёт и на почту.</summary>
    [RelayCommand]
    private async Task NewKey()
    {
        var r = await _c.ServerKeyActionAsync(api => api.OwnCellKeyAsync(Cell));
        if (r is not null)
        {
            _c.LastError = $"Готов ключ «{r["name"]?.GetValue<string>()}» в ячейке {Cell}: он придёт и на почту.";
            await _reload();
        }
    }

    [RelayCommand]
    private async Task Remove()
    {
        if (await Dialogs.ConfirmAsync("Убрать свою ячейку?",
                $"Ячейка {Cell} ({_cell.Ip}) уйдёт из системы vampn, её ключи перестанут работать. Сам сервер останется как есть: vampn его не удаляет."))
        {
            var r = await _c.ServerKeyActionAsync(api => api.OwnCellDeleteAsync(Cell));
            if (r is not null)
            {
                _c.LastError = $"Ячейка {Cell} убрана.";
                await _reload();
            }
        }
    }
}

/// <summary>Заявка на свою ячейку: сервер разбирается на homeserv, итог приходит и на почту.</summary>
public sealed record OwnRequestRow(string Title, string StateText, bool Failed)
{
    public static OwnRequestRow From(OwnCellRequest r) => new($"Сервер {r.Ip}", r.State switch
    {
        "running" => r.Text ?? "разбирается",
        "ok" => "готово: " + r.Text,
        "refused" => "не взят: " + r.Text,
        "failed" => "не вышло: " + r.Text,
        _ => "ждёт разбора",
    }, r.State is "refused" or "failed");
}

/// <summary>Свои ячейки на странице ключей: свой сервер в системе vampn и до 30 своих ключей в нём.</summary>
public sealed partial class KeysViewModel
{
    private OwnCellTerms? _terms;
    private int _ownLoads;

    public ObservableCollection<OwnCellRow> OwnCells { get; } = new();

    public ObservableCollection<OwnRequestRow> OwnRequests { get; } = new();

    /// <summary>Сервер vampn умеет свои ячейки (старый сервер отвечает 404 - раздела нет).</summary>
    [ObservableProperty]
    private bool _ownSupported;

    [ObservableProperty]
    private bool _hasOwnCells;

    [ObservableProperty]
    private bool _hasOwnRequests;

    [ObservableProperty]
    private bool _ownLoading;

    private void InitOwnCells()
    {
        _c.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is nameof(AppController.LoggedIn))
            {
                _ = LoadOwnCellsAsync();
            }
        };
        _ = LoadOwnCellsAsync();
    }

    [RelayCommand]
    private Task RefreshOwn() => LoadOwnCellsAsync();

    internal async Task LoadOwnCellsAsync()
    {
        if (!_c.LoggedIn)
        {
            OwnCells.Clear();
            OwnRequests.Clear();
            HasOwnCells = HasOwnRequests = OwnSupported = false;
            return;
        }
        var load = ++_ownLoads;
        OwnLoading = true;
        try
        {
            var own = await _c.Api.OwnCellsAsync();
            if (load != _ownLoads)
            {
                return;
            }
            _terms = own.Terms;
            OwnCells.Clear();
            foreach (var cell in own.Cells.OrderBy(x => x.Cell))
            {
                OwnCells.Add(new OwnCellRow(_c, cell, LoadOwnCellsAsync));
            }
            OwnRequests.Clear();
            foreach (var r in own.Requests ?? [])
            {
                OwnRequests.Add(OwnRequestRow.From(r));
            }
            HasOwnCells = OwnCells.Count > 0;
            HasOwnRequests = OwnRequests.Count > 0;
            OwnSupported = true;
        }
        catch (ApiException e) when (e.Status == 404)
        {
            OwnSupported = false;   // сервер vampn ещё без своих ячеек
        }
        catch (Exception e) when (e is ApiException or HttpRequestException or TaskCanceledException)
        {
            OwnSupported = OwnSupported || OwnCells.Count > 0;   // прежний список остаётся, ошибка - не повод прятать раздел
        }
        finally
        {
            if (load == _ownLoads)
            {
                OwnLoading = false;
            }
        }
    }

    /// <summary>Отдать свой сервер системе: условие, адрес, вход по ssh (пароль или ключ уходит один раз и нигде не хранится).</summary>
    [RelayCommand]
    private async Task AddOwnCell()
    {
        if (_terms is null)
        {
            await LoadOwnCellsAsync();
        }
        if (_terms is not { } terms)
        {
            _c.LastError = "Сервер vampn сейчас не ответил: попробуйте ещё раз.";
            return;
        }
        var answer = await Form.AskAsync("Своя ячейка",
            "Ваш сервер станет ячейкой vampn: в ней можно выпустить до 30 своих ключей. Подойдёт чистый сервер с Ubuntu или Debian.",
            [
                new NoteField(terms.Text),
                new TextField("ip", "Адрес сервера (IPv4)", Watermark: "203.0.113.10"),
                new TextField("port", "Порт ssh", "22"),
                new TextField("login", "Логин ssh", "root", Watermark: "root или пользователь с sudo"),
                new ChoiceField("auth", "Как войти", [new("password", "пароль"), new("key", "приватный ключ ssh (файл)")], "password"),
                new TextField("password", "Пароль (для «пароль»)", Password: true),
                new NoteField("Пароль или ключ нужен один раз: им vampn кладёт на сервер свой ключ входа и больше их нигде не хранит."),
                new CheckField("accept", "Принимаю условие: сервер работает на vampn и может быть взят в общий пул"),
            ],
            okText: "Отдать сервер",
            validate: v =>
            {
                if (v.GetValueOrDefault("ip", "").Trim().Length == 0)
                {
                    return "Впишите адрес сервера.";
                }
                if (!int.TryParse(v.GetValueOrDefault("port", "22").Trim(), out var p) || p is < 1 or > 65535)
                {
                    return "Порт ssh: число от 1 до 65535.";
                }
                if (v.GetValueOrDefault("auth") == "password" && v.GetValueOrDefault("password", "").Length == 0)
                {
                    return "Впишите пароль или выберите вход по ключу.";
                }
                return v.GetValueOrDefault("accept") == "1" ? null : "Без согласия с условием сервер не подключить.";
            });
        if (answer is null)
        {
            return;
        }
        string? key = null;
        if (answer.GetValueOrDefault("auth") == "key")
        {
            var path = await Dialogs.OpenFileAsync("Приватный ключ ssh", ["*"]);
            if (path is null)
            {
                return;
            }
            if (new FileInfo(path).Length > 16000)
            {
                _c.LastError = "Это не похоже на приватный ключ ssh: файл слишком большой.";
                return;
            }
            key = await File.ReadAllTextAsync(path);
            if (!key.Contains("PRIVATE KEY", StringComparison.Ordinal))
            {
                _c.LastError = "Это не приватный ключ ssh (нужен файл вида id_ed25519 или .pem, не .pub).";
                return;
            }
        }
        var ip = answer["ip"].Trim();
        var r = await _c.ServerKeyActionAsync(api => api.OwnCellRequestAsync(ip, int.Parse(answer["port"].Trim()),
            answer.GetValueOrDefault("login", "root").Trim() is { Length: > 0 } l ? l : "root",
            key is null ? answer.GetValueOrDefault("password") : null, key, terms.Version), refresh: false);
        if (r is not null)
        {
            _c.LastError = r["text"]?.GetValue<string>() ?? "Сервер ушёл на разбор: итог придёт на почту.";
            await LoadOwnCellsAsync();
        }
    }
}
