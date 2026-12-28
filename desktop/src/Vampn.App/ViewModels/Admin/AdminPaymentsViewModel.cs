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

    public bool CanReject => Order.Receipt && Order.Status is ("receipt_uploaded" or "verified");

    public bool HasReceipt => Order.Receipt;

    public string Details
    {
        get
        {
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

/// <summary>Оплаты: через Т-Банк приходят сами; старые чеки можно проверить.</summary>
public sealed partial class AdminPaymentsViewModel : ObservableObject
{
    private readonly AdminViewModel _a;

    public AdminPaymentsViewModel(AdminViewModel a) => _a = a;

    public bool Loaded { get; private set; }

    public ObservableCollection<OrderRow> Orders { get; } = new();

    public List<string> Filters { get; } = ["оплачены", "старые чеки на проверке", "сняты", "все"];

    private static readonly string?[] FilterStatus = ["verified", "receipt_uploaded", "rejected", null];

    [ObservableProperty]
    private int _filterIndex;

    [ObservableProperty]
    private string _empty = "";

    partial void OnFilterIndexChanged(int value) => _ = LoadOrdersAsync();

    [RelayCommand]
    public async Task LoadAsync()
    {
        await LoadOrdersAsync();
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
        Empty = orders.Count > 0 ? "" : status == "receipt_uploaded" ? "Новых чеков нет." : "Оплат нет.";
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
}
