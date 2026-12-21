using System.Text.Json;
using System.Text.Json.Nodes;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Controller;
using Vampn.App.Platform;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels;

/// <summary>Общее для ключей на сервере: подпись, закрепление, .conf и vpn:// для AmneziaVPN.</summary>
internal static class ServerKeyActions
{
    public static async Task Label(AppController c, string name, string? current)
    {
        var text = await Dialogs.AskTextAsync("Подпись ключа", "Своими словами, до 40 знаков: «телефон», «ноутбук мамы». Видна только вам, во всех ваших vampn.",
            current ?? "", multiline: false);
        if (text is not null)
        {
            await c.ServerKeyActionAsync(api => api.KeyPrefsAsync(name, null, text.Trim()));
        }
    }

    public static Task Pin(AppController c, string name, bool pinned) => c.ServerKeyActionAsync(api => api.KeyPrefsAsync(name, !pinned, null));

    /// <summary>Ключ для AmneziaVPN: файл .conf (и vpn:// в буфер обмена).</summary>
    public static async Task Conf(AppController c, string title, Func<VampnApi, Task<KeyToken>> get)
    {
        var token = await c.ServerKeyActionAsync(get, refresh: false);
        if (token is null)
        {
            return;
        }
        if (token.Link is { Length: > 0 } link)
        {
            await Dialogs.CopyAsync(link);
        }
        if (token.Conf is { Length: > 0 } conf)
        {
            var safe = string.Concat(title.Select(ch => char.IsLetterOrDigit(ch) || ch is '.' or '_' or '-' ? ch : '-'));
            await Dialogs.SaveTextFileAsync("Ключ для AmneziaVPN", safe + ".conf", "conf", conf.EndsWith('\n') ? conf : conf + "\n");
        }
        c.LastError = token.Link is { Length: > 0 } ? "Ключ (токен) vpn:// скопирован: вставьте его в AmneziaVPN. Это сам ключ - не показывайте его чужим." : null;
    }
}

/// <summary>Мой ключ на сервере vampn: работает, у друга, отправлен файлом, ждёт оплаты; действия с ним.</summary>
public sealed partial class ServerKeyRow : ObservableObject
{
    private readonly AppController _c;
    private readonly MyKey _k;

    public ServerKeyRow(AppController c, MyKey k)
    {
        _c = c;
        _k = k;
        var share = k.Share;
        var status = share?["status"]?.GetValue<string>();
        var via = share?["via"]?.GetValue<string>();
        var to = share?["to_email"]?.GetValue<string>();
        StateText = status switch
        {
            "accepted" => $"у друга: {to}",
            "offered" when via == "file" => "отправлен файлом или ссылкой: ждём, пока друг откроет",
            "offered" when via == "qr" => "показан QR-код",
            "offered" => $"предложен: {to}",
            _ when IsPausedKey(k) => "отозван вами: не работает, пока вы его не вернёте",
            _ => k.State switch
            {
                "pending" => "ждёт оплаты",
                "suspended" => "отключён",
                "unpaid" => "не оплачен",
                _ => "работает",
            },
        };
        if (k.OwnCell is { } own)
        {
            StateText = $"ключ своей ячейки {own} · " + StateText;
        }
        Shared = share is not null;
        CanShare = k.InPool && k.Active && share is null;
        // отозвать сам: свой работающий ключ, не у друга (отданный - «отозвать у друга»); новый сервер присылает pinned
        CanRevoke = CanShare && k.Pinned is not null;
        Paused = IsPausedKey(k);
        RecallText = status == "accepted" ? "Отозвать у друга" : "Отменить передачу";
    }

    private static bool IsPausedKey(MyKey k) => k.InPool && !k.Active && k.RevokedReason == "revoked_by_owner";

    public string Name => _k.Name;

    public string Title => _k.Title;

    public string Sub => _k.Label is { Length: > 0 } ? _k.Profile ?? _k.Name : "";

    public string StateText { get; }

    public bool Pinned => _k.Pinned == true;

    public string PinGlyph => Pinned ? "★" : "☆";

    public bool Shared { get; }

    public bool CanShare { get; }

    public bool CanRevoke { get; }

    public bool Paused { get; }

    public string RecallText { get; }

    [RelayCommand]
    private Task TogglePin() => ServerKeyActions.Pin(_c, Name, Pinned);

    [RelayCommand]
    private Task SetLabel() => ServerKeyActions.Label(_c, Name, _k.Label);

    [RelayCommand]
    private Task Conf() => ServerKeyActions.Conf(_c, Title, api => api.KeyLinkAsync(Name));

    [RelayCommand]
    private async Task Recall()
    {
        var accepted = _k.Share?["status"]?.GetValue<string>() == "accepted";
        if (!accepted || await Dialogs.ConfirmAsync("Отозвать ключ у друга?", $"Ключ «{Title}» перевыпустится: у друга он перестанет работать, а у вас заработает снова."))
        {
            await _c.ServerKeyActionAsync(api => api.RecallAsync(Name));
        }
    }

    /// <summary>Отозвать свой ключ: перестаёт работать везде (и в AmneziaVPN), остаётся в моих ключах, вернуть можно.</summary>
    [RelayCommand]
    private async Task Revoke()
    {
        if (await Dialogs.ConfirmAsync("Отозвать ключ?", $"«{Title}» сразу перестанет работать везде, в том числе в AmneziaVPN. Он останется в ваших ключах: вернуть его можно в любой момент, с новыми ключами шифрования."))
        {
            await _c.ServerKeyActionAsync(api => api.RevokeKeyAsync(Name));
        }
    }

    [RelayCommand]
    private Task Restore() => _c.ServerKeyActionAsync(api => api.RestoreKeyAsync(Name));

    [RelayCommand]
    private async Task Delete()
    {
        if (await Dialogs.ConfirmAsync("Удалить ключ?", $"«{Title}» перестанет работать везде{(Shared ? ", в том числе у друга" : "")}, место освободится для нового ключа. Вернуть его нельзя."))
        {
            await _c.ServerKeyActionAsync(api => api.DeleteKeyAsync(Name));
        }
    }

    /// <summary>Передать: QR-кодом (друг сканирует его в vampn на телефоне), файлом .vampn или ссылкой (7 дней), по почте.</summary>
    [RelayCommand]
    private async Task Share()
    {
        var answer = await Form.AskAsync($"Передать ключ {Title}",
            "Ключ уходит к другу целиком: пока он у друга, вы им не пользуетесь. Забрать можно в любой момент.",
            [
                new ChoiceField("how", "Как передать", [
                    new("file", "файлом .vampn и ссылкой (7 дней, один раз)"),
                    new("qr", "QR-кодом на экране (10 минут)"),
                    new("email", "по почте (друг уже есть в vampn)"),
                ], "file"),
                new TextField("email", "Почта друга (для «по почте»)", Watermark: "name@example.com"),
            ]);
        if (answer is null)
        {
            return;
        }
        var how = answer.GetValueOrDefault("how", "file");
        var email = answer.GetValueOrDefault("email", "").Trim();
        if (how == "email" && email.Length == 0)
        {
            _c.LastError = "Впишите почту друга.";
            return;
        }
        var result = await _c.ServerKeyActionAsync(api => api.ShareAsync(Name, how == "email" ? email : null, how == "file"));
        if (result is null)
        {
            return;
        }
        if (how == "qr" && result.Qr is { Length: > 0 } qr)
        {
            await Dialogs.ShowImageAsync("Друг открывает vampn → «ключи» → «ключ друга» и сканирует код", QrImage.Encode(qr));
        }
        else if (how == "file" && result.File is { } file)
        {
            var server = file["server"]?.GetValue<string>() ?? _c.Api.BaseUrl;
            var code = file["code"]?.GetValue<string>() ?? "";
            var link = ShareCode.WebLink(server, code);
            await Dialogs.CopyAsync(link);
            var saved = await Dialogs.SaveTextFileAsync("Файл ключа vampn", result.Filename ?? Title + ".vampn", "vampn",
                file.ToJsonString(new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }));
            _c.LastError = (saved ? "Файл сохранён. " : "") + $"Ссылка скопирована: {link} - отправьте файл или ссылку другу. Кто первым откроет, тот и получит ключ.";
        }
        else if (how == "email")
        {
            _c.LastError = "Ключ предложен: как только друг его примет, ключ будет у него.";
        }
    }
}

/// <summary>Ключ, который мне передали: предложен (принять/отказаться) или у меня (подпись, закрепить, .conf, вернуть).</summary>
public sealed partial class IncomingRow : ObservableObject
{
    private readonly AppController _c;
    private readonly IncomingKey _k;

    public IncomingRow(AppController c, IncomingKey k)
    {
        _c = c;
        _k = k;
    }

    public string Title => _k.Label is { Length: > 0 } l ? l : _k.Profile ?? _k.Name ?? "ключ";

    public string From => $"от {_k.OwnerEmail}" + (_k.Label is { Length: > 0 } ? $" · {_k.Profile ?? _k.Name}" : "");

    public bool IsOffered => _k.Status == "offered";

    public bool IsAccepted => _k.Status == "accepted";

    public bool HasPrefs => IsAccepted && _k.Pinned is not null && _k.Name is not null;

    public string StateText => IsOffered ? "предложен вам" : _k.Active ? "у вас" : "отключён у владельца";

    public string PinGlyph => _k.Pinned == true ? "★" : "☆";

    [RelayCommand]
    private Task Accept() => _c.ServerKeyActionAsync(api => api.AcceptShareAsync(_k.Id));

    [RelayCommand]
    private Task Decline() => _c.ServerKeyActionAsync(api => api.DeclineShareAsync(_k.Id));

    [RelayCommand]
    private async Task GiveBack()
    {
        if (await Dialogs.ConfirmAsync("Вернуть ключ владельцу?", $"Ключ «{Title}» перестанет работать у вас."))
        {
            await _c.ServerKeyActionAsync(api => api.ReturnShareAsync(_k.Id));
        }
    }

    [RelayCommand]
    private Task TogglePin() => _k.Name is { } n ? ServerKeyActions.Pin(_c, n, _k.Pinned == true) : Task.CompletedTask;

    [RelayCommand]
    private Task SetLabel() => _k.Name is { } n ? ServerKeyActions.Label(_c, n, _k.Label) : Task.CompletedTask;

    [RelayCommand]
    private Task Conf() => ServerKeyActions.Conf(_c, Title, api => api.ShareConfAsync(_k.Id));
}
