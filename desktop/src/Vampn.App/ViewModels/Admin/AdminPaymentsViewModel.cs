using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

public sealed partial class OrderRow : ObservableObject
{
    private readonly AdminPaymentsViewModel _owner;

    public OrderRow(AdminPaymentsViewModel owner, AdminOrder o)
    {
        _owner = owner;
        Order = o;
    }

    public AdminOrder Order { get; }

    public string Title => $"№{Order.Id} · {Order.Account ?? "без ключа"} · {AdminFormat.Months(Order.Months)} · {AdminFormat.Rub(Order.Amount)}";

    public string Who => Order.Email ?? "";

    public string StatusText => AdminFormat.Order(Order.Status);

    public bool NeedsCheck => Order.Status == "receipt_uploaded";

    public bool CanReject => Order.Status is "receipt_uploaded" or "verified";

    public bool HasReceipt => Order.Receipt;

    public string Details
    {
        get
        {
            var r = Order.Requisites;
            var pay = r is null ? "" : r.Kind == "alipay"
                ? $"Alipay {r.Alipay}"
                : string.Join(", ", new[] { r.Bank, r.Holder, r.Card, r.Phone }.Where(s => s is { Length: > 0 }));
            var parts = new List<string> { "создан " + AdminFormat.When(Order.CreatedAt) };
            if (Order.ReceiptAt is { Length: > 0 })
            {
                parts.Add("чек " + AdminFormat.When(Order.ReceiptAt));
            }
            if (Order.PeriodUntil is { Length: > 0 })
            {
                parts.Add("оплачено до " + AdminFormat.Day(Order.PeriodUntil));
            }
            if (Order.CheckedAt is { Length: > 0 })
            {
                parts.Add("проверен " + AdminFormat.When(Order.CheckedAt) + (Order.CheckedBy is { Length: > 0 } b ? " · " + b : ""));
            }
            if (Order.RejectReason is { Length: > 0 } why)
            {
                parts.Add("причина: " + why);
            }
            if (pay.Length > 0)
            {
                parts.Add("реквизиты: " + pay);
            }
            return string.Join(" · ", parts);
        }
    }

    [RelayCommand]
    private Task Receipt() => _owner.ReceiptAsync(this);

    [RelayCommand]
    private Task Verify() => _owner.VerifyAsync(this);

    [RelayCommand]
    private Task Reject() => _owner.RejectAsync(this);
}

public sealed partial class MethodRow : ObservableObject
{
    private readonly AdminPaymentsViewModel _owner;

    public MethodRow(AdminPaymentsViewModel owner, PaymentMethod m)
    {
        _owner = owner;
        Method = m;
    }

    public PaymentMethod Method { get; }

    public string Title => Method.Kind == "alipay"
        ? $"Alipay · {Method.AlipayAccount} · {Method.HolderName}"
        : string.Join(" · ", new[] { Method.Bank, Method.HolderName, Method.CardNumber, Method.SbpPhone }.Where(s => s is { Length: > 0 }));

    public string Info => (Method.Active ? "показываются покупателям" : "выключены")
        + (Method.LastUsedAt is { Length: > 0 } used ? " · последний раз " + AdminFormat.When(used) : "");

    public string ToggleText => Method.Active ? "выключить" : "включить";

    [RelayCommand]
    private Task Toggle() => _owner.ToggleMethodAsync(this);
}

/// <summary>Оплаты: чеки на проверку и реквизиты, которые видит покупатель.</summary>
public sealed partial class AdminPaymentsViewModel : ObservableObject
{
    private readonly AdminViewModel _a;

    public AdminPaymentsViewModel(AdminViewModel a) => _a = a;

    public bool Loaded { get; private set; }

    public ObservableCollection<OrderRow> Orders { get; } = new();

    public ObservableCollection<MethodRow> Methods { get; } = new();

    public List<string> Filters { get; } = ["на проверке", "ждут оплаты", "проверены", "отклонены", "все"];

    private static readonly string?[] FilterStatus = ["receipt_uploaded", "created", "verified", "rejected", null];

    [ObservableProperty]
    private int _filterIndex;

    [ObservableProperty]
    private string _empty = "";

    partial void OnFilterIndexChanged(int value) => _ = LoadOrdersAsync();

    [RelayCommand]
    public async Task LoadAsync()
    {
        await LoadOrdersAsync();
        var (ok, methods) = await _a.RunAsync("реквизиты", ct => _a.Api.AdminPaymentMethodsAsync(ct));
        if (ok && methods is not null)
        {
            Methods.Clear();
            foreach (var m in methods)
            {
                Methods.Add(new MethodRow(this, m));
            }
        }
        Loaded = true;
    }

    private async Task LoadOrdersAsync()
    {
        var status = FilterStatus[Math.Clamp(FilterIndex, 0, FilterStatus.Length - 1)];
        var (ok, orders) = await _a.RunAsync("оплаты", ct => _a.Api.AdminOrdersAsync(status, ct));
        if (!ok || orders is null)
        {
            return;
        }
        Orders.Clear();
        foreach (var o in orders)
        {
            Orders.Add(new OrderRow(this, o));
        }
        Empty = orders.Count > 0 ? "" : status == "receipt_uploaded" ? "Новых чеков нет." : "Заказов нет.";
    }

    public async Task ReceiptAsync(OrderRow row)
    {
        var (ok, r) = await _a.RunAsync($"чек №{row.Order.Id}", ct => _a.Api.AdminOrderReceiptAsync(row.Order.Id, ct));
        if (!ok || r.Data is null)
        {
            return;
        }
        if (r.ContentType is { } type && type.StartsWith("image/", StringComparison.Ordinal))
        {
            try
            {
                await Dialogs.ShowImageAsync($"Чек №{row.Order.Id} · {row.Order.Account}", r.Data);
                return;
            }
            catch (Exception e) when (e is ArgumentException or InvalidOperationException or NotSupportedException)
            {
                // не картинка, которую умеет Avalonia (например, HEIC): сохраняем файлом
            }
        }
        var ext = r.ContentType switch
        {
            "application/pdf" => ".pdf",
            "image/heic" => ".heic",
            "image/jpeg" => ".jpg",
            "image/png" => ".png",
            _ => ".bin",
        };
        var path = Path.Combine(Path.GetTempPath(), $"vampn-receipt-{row.Order.Id}{ext}");
        await File.WriteAllBytesAsync(path, r.Data);
        _a.Write($"чек №{row.Order.Id}", "Чек сохранён: " + path);
    }

    public async Task VerifyAsync(OrderRow row)
    {
        if (!await Dialogs.ConfirmAsync("Чек сходится?", $"Подтвердить оплату №{row.Order.Id} ({AdminFormat.Rub(row.Order.Amount)}, {row.Order.Account}): срок подписки продлится."))
        {
            return;
        }
        var (ok, _) = await _a.RunAsync($"подтвердить №{row.Order.Id}", ct => _a.Api.AdminVerifyOrderAsync(row.Order.Id, ct), o => "статус: " + AdminFormat.Order(o.Status));
        if (ok)
        {
            await LoadOrdersAsync();
        }
    }

    public async Task RejectAsync(OrderRow row)
    {
        var reason = await Dialogs.AskTextAsync("Отклонить оплату", $"Срок этого заказа снимется. Если другого оплаченного срока нет, ключ «{row.Order.Account}» отключится. "
            + "Причина уйдёт человеку в письме.", "перевода нет", multiline: false);
        if (reason is not { Length: > 0 })
        {
            return;
        }
        var (ok, _) = await _a.RunAsync($"отклонить №{row.Order.Id}", ct => _a.Api.AdminRejectOrderAsync(row.Order.Id, reason.Trim(), ct), o => "статус: " + AdminFormat.Order(o.Status));
        if (ok)
        {
            await LoadOrdersAsync();
        }
    }

    public async Task ToggleMethodAsync(MethodRow row)
    {
        var (ok, _) = await _a.RunAsync((row.Method.Active ? "выключить" : "включить") + " реквизиты",
            ct => _a.Api.AdminPaymentMethodPatchAsync(row.Method.Id, new PaymentMethodInput(Active: !row.Method.Active), ct), _ => "готово");
        if (ok)
        {
            await LoadAsync();
        }
    }

    [RelayCommand]
    private async Task AddMethod()
    {
        var v = await Form.AskAsync("Новые реквизиты", "Их увидит покупатель при оплате подписки.",
            [
                new ChoiceField("kind", "Как платить", [new("transfer", "перевод по карте или СБП"), new("alipay", "Alipay (перевод из Т-Банка или Сбера)")]),
                new TextField("bank", "Банк", Watermark: "Т-Банк"),
                new TextField("holder", "Получатель", Watermark: "Иван И."),
                new TextField("card", "Номер карты", Watermark: "2200 0000 0000 0000"),
                new TextField("phone", "Телефон для СБП", Watermark: "+7 900 000-00-00"),
                new TextField("alipay", "Alipay: телефон с кодом страны, почта или ID"),
            ], "Добавить", v => v["holder"].Trim().Length == 0 ? "Нужен получатель."
                : v["kind"] == "alipay" ? (v["alipay"].Trim().Length == 0 ? "Нужен счёт Alipay." : null)
                : v["card"].Trim().Length == 0 && v["phone"].Trim().Length == 0 ? "Нужен номер карты или телефон для СБП." : null);
        if (v is null)
        {
            return;
        }
        static string? N(string s) => s.Trim().Length > 0 ? s.Trim() : null;
        var input = new PaymentMethodInput(v["kind"], N(v["bank"]), N(v["holder"]), N(v["card"]), N(v["phone"]), N(v["alipay"]), true);
        var (ok, _) = await _a.RunAsync("новые реквизиты", ct => _a.Api.AdminPaymentMethodCreateAsync(input, ct), _ => "добавлены");
        if (ok)
        {
            await LoadAsync();
        }
    }
}
