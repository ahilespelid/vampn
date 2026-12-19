using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Vampn.App.Views;
using Vampn.Core.Api;

namespace Vampn.App.ViewModels.Admin;

public sealed partial class VoteRow : ObservableObject
{
    private readonly AdminJournalViewModel _owner;

    public VoteRow(AdminJournalViewModel owner, AdminVote v)
    {
        _owner = owner;
        Vote = v;
    }

    public AdminVote Vote { get; }

    public string Title => $"{(Vote.Title is { Length: > 0 } t ? t : AdminFormat.VoteAction(Vote.Action))} · ячейка {Vote.Cell}";

    public string Info => $"{AdminFormat.VoteStatus(Vote.Status)} · голосов {Vote.Voters} из {Vote.Active} активных ({Vote.Percent:0}%, тревога с {Vote.AlertPercent:0}%)"
        + $" · нажатий {Vote.Presses}" + (Vote.LastPressAt is { Length: > 0 } last ? " · последнее " + AdminFormat.When(last) : "")
        + (Vote.DecisionNote is { Length: > 0 } note ? " · " + note : "");

    public bool Live => Vote.Status is "open" or "alerted";

    public bool Alerted => Vote.Status == "alerted";

    [RelayCommand]
    private Task Approve() => _owner.DecideAsync(this, approve: true);

    [RelayCommand]
    private Task Reject() => _owner.DecideAsync(this, approve: false);
}

public sealed partial class JobRow : ObservableObject
{
    private readonly AdminJournalViewModel _owner;

    public JobRow(AdminJournalViewModel owner, AdminJob j)
    {
        _owner = owner;
        Job = j;
    }

    public AdminJob Job { get; }

    public string Title => $"#{Job.Id} vampn {Job.Sub}{(Job.Arg is { Length: > 0 } a ? " " + a : "")}" + (Job.Cell is int c ? $" (ячейка {c})" : "");

    public string Info => AdminFormat.Job(Job.Status) + (Job.ExitCode is int code && code != 0 ? $" · код {code}" : "")
        + " · " + AdminFormat.Source(Job.Source) + (Job.RequestedBy is { Length: > 0 } by ? " · " + by : "")
        + " · " + AdminFormat.When(Job.CreatedAt);

    public bool Failed => Job.Status is "failed" || Job.ExitCode is > 0;

    [RelayCommand]
    private Task Open() => _owner.OpenJobAsync(this);
}

/// <summary>Голоса людей («сменить IP», «перезагрузить», «аварийный») и журнал заданий vampn.</summary>
public sealed partial class AdminJournalViewModel : ObservableObject
{
    private readonly AdminViewModel _a;

    public AdminJournalViewModel(AdminViewModel a) => _a = a;

    public bool Loaded { get; private set; }

    public ObservableCollection<VoteRow> Votes { get; } = new();

    public ObservableCollection<JobRow> Jobs { get; } = new();

    [ObservableProperty]
    private bool _allVotes;

    [ObservableProperty]
    private string _votesEmpty = "";

    partial void OnAllVotesChanged(bool value) => _ = LoadVotesAsync();

    [RelayCommand]
    public async Task LoadAsync()
    {
        await LoadVotesAsync();
        var (ok, jobs) = await _a.RunAsync("журнал заданий", ct => _a.Api.AdminJobsAsync(60, ct));
        if (ok && jobs is not null)
        {
            Jobs.Clear();
            foreach (var j in jobs)
            {
                Jobs.Add(new JobRow(this, j));
            }
        }
        Loaded = true;
    }

    private async Task LoadVotesAsync()
    {
        var (ok, votes) = await _a.RunAsync("голоса", ct => _a.Api.AdminVotesAsync(AllVotes ? "" : "live", ct));
        if (!ok || votes is null)
        {
            return;
        }
        Votes.Clear();
        foreach (var v in votes)
        {
            Votes.Add(new VoteRow(this, v));
        }
        VotesEmpty = votes.Count > 0 ? "" : AllVotes ? "Голосований не было." : "Открытых голосований нет.";
    }

    public async Task DecideAsync(VoteRow row, bool approve)
    {
        string? note = null;
        if (approve)
        {
            if (!await Dialogs.ConfirmAsync("Выполнить?", $"«{row.Title}»: vampn выполнит это действие сейчас."))
            {
                return;
            }
        }
        else
        {
            note = await Dialogs.AskTextAsync("Отклонить голосование", "Короткая причина (видна в журнале).", "", multiline: false);
            if (note is null)
            {
                return;
            }
        }
        var (ok, _) = await _a.RunAsync((approve ? "одобрить: " : "отклонить: ") + row.Title,
            ct => _a.Api.AdminDecideVoteAsync(row.Vote.Id, approve, string.IsNullOrWhiteSpace(note) ? null : note.Trim(), ct),
            v => AdminFormat.VoteStatus(v.Status) + (v.JobId is int id ? $" · задание #{id}" : ""));
        if (ok)
        {
            await LoadAsync();
        }
    }

    public async Task OpenJobAsync(JobRow row)
    {
        var (ok, j) = await _a.RunAsync($"задание #{row.Job.Id}", ct => _a.Api.AdminJobAsync(row.Job.Id, ct));
        if (ok && j is not null)
        {
            var text = $"{row.Title}\n{row.Info}\n" + (j.StartedAt is { Length: > 0 } ? "начато " + AdminFormat.When(j.StartedAt) : "")
                + (j.FinishedAt is { Length: > 0 } ? " · закончено " + AdminFormat.When(j.FinishedAt) : "") + "\n\n"
                + (j.Output is { Length: > 0 } o ? o : "(вывода нет)") + (j.Error is { Length: > 0 } e ? "\n\nОШИБКИ:\n" + e : "");
            await Dialogs.ShowTextAsync($"Задание #{row.Job.Id}", text);
        }
    }
}
