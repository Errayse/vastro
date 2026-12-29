using System;
using System.Diagnostics;
using System.Linq;
using Godot;

namespace Vastro;

public partial class Main : Node
{
    public override void _Ready()
    {
        var args = OS.GetCmdlineUserArgs();
        if (args.Contains("--check")) { Check(); return; }
    }

    /// Сверяет острова с теми, что построила текущая игра.
    private void Check()
    {
        var bad = 0;
        foreach (var r in Db.Read<Reference[]>("reference"))
        {
            var t = Stopwatch.GetTimestamp();
            var w = new World((uint)r.Seed, Db.Level(r.Id));
            var ms = Stopwatch.GetElapsedTime(t).TotalMilliseconds;
            var same = w.Sum == r.Sum && w.Props.Count == r.Props && w.Attempt == r.Attempt;
            if (!same) bad++;
            GD.Print($"{(same ? "ok " : "НЕ СОШЛОСЬ")} {r.Id} {r.Seed}: {ms:F0} мс, в браузерной версии {r.Ms} мс{(same ? "" : $"  attempt {w.Attempt}/{r.Attempt} colliders {w.Colliders.Count}/{r.Colliders} props {w.Props.Count}/{r.Props} pois {w.Pois.Count}/{r.Pois} pads {w.Pads.Count}/{r.Pads} islets {w.Islets.Count}/{r.Islets} vents {w.Vents.Count}/{r.Vents} {string.Join("; ", w.Faults)}")}");
        }
        GD.Print(bad == 0 ? "Все острова совпали." : $"Не совпало: {bad}");
        GetTree().Quit(bad == 0 ? 0 : 1);
    }
}
