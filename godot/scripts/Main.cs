using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using Godot;

namespace Vastro;

public partial class Main : Node
{
    public override void _Ready()
    {
        var args = OS.GetCmdlineUserArgs();
        if (Arg(args, "--view", "") is { Length: > 0 } view)
        {
            var wh = view.Split('x').Select(int.Parse).ToArray();
            DisplayServer.WindowSetMode(DisplayServer.WindowMode.Windowed);
            DisplayServer.WindowSetSize(new(wh[0], wh[1]));
        }
        if (args.Contains("--check")) { Check(); return; }
        if (args.Contains("--bake")) { _ = Bake(args); return; }
        if (args.Contains("--tour")) { _ = Tour(args); return; }
    }

    /// Программному рендеру долго прибирать за собой, а снимки уже на диске.
    private static void Exit() => OS.Kill(OS.GetProcessId());

    private async Task Frames(int n)
    {
        for (var i = 0; i < n; i++) await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame);
    }

    /// Рисует текстуры земли, камня и тумана один раз, чтобы игра только читала готовое.
    private async Task Bake(string[] args)
    {
        System.IO.Directory.CreateDirectory(ProjectSettings.GlobalizePath("res://assets/tex"));
        var i = 0;
        foreach (var name in new[] { "turf", "path", "rock", "grain", "mist" })
        {
            if (Arg(args, "--only", name) != name) { i++; continue; }
            var mat = new ShaderMaterial { Shader = GD.Load<Shader>("res://shaders/surfaces.gdshader") };
            mat.SetShaderParameter("layer", i++);
            var size = name == "mist" ? 512 : 1024;
            var view = new SubViewport { Size = new(size, size), TransparentBg = true, Disable3D = true, RenderTargetUpdateMode = SubViewport.UpdateMode.Always };
            view.AddChild(new ColorRect { Size = new(size, size), Material = mat });
            AddChild(view);
            await Frames(4);
            view.GetTexture().GetImage().SavePng($"res://assets/tex/{name}.png");
            view.QueueFree();
            GD.Print("готово ", name);
        }
        GetTree().Quit();
    }

    private static string Arg(string[] args, string key, string none) => args.FirstOrDefault(a => a.StartsWith(key + "="))?[(key.Length + 1)..] ?? none;

    /// Снимает остров с нескольких мест.
    private async Task Tour(string[] args)
    {
        var level = Db.Level(Arg(args, "--level", "gardens"));
        var dir = Arg(args, "--out", "/tmp/tour");
        System.IO.Directory.CreateDirectory(dir);
        Assets.Load();
        var w = new World(uint.Parse(Arg(args, "--seed", "7")), level);
        var env = new Env(w, Enum.Parse<Quality>(Arg(args, "--q", "High")));
        AddChild(env);
        var cam = new Camera3D { Fov = 95, KeepAspect = Camera3D.KeepAspectEnum.Width, Near = 0.05f, Far = 2400, Current = true };
        AddChild(cam);
        var lamp = w.Props.Where(p => p.Model == "lamp").OrderBy(p => U.Fast(p.X - w.Spawn.X, p.Z - w.Spawn.Z)).Skip(3).First();
        var beacon = w.Pois.First(p => p.Kind == "beacon");
        var shots = new Dictionary<string, (V3 At, V3 To)>
        {
            ["spawn"] = (w.Spawn, new V3(0, w.Spawn.Y, 0)),
            ["lamp"] = (new V3(lamp.X + 7, 0, lamp.Z + 5), new V3(lamp.X, lamp.Y + 1.5, lamp.Z)),
            ["beacon"] = (new V3(beacon.X + 17, 0, beacon.Z + 9), new V3(beacon.X, beacon.Y + 4, beacon.Z)),
            ["arena"] = (new V3(w.Arena.X + 18, 0, w.Arena.Z + 14), w.Arena + new V3(0, 2, 0)),
            ["sun"] = (new V3(lamp.X - 4, 0, lamp.Z + 9), new V3(lamp.X + 4.5, lamp.Y + 5, lamp.Z - 7.9)),
        };
        var only = Arg(args, "--shot", "");
        env.SetBeacon(0, 1);
        foreach (var (name, (at, to)) in shots)
        {
            if (only != "" && !only.Split(',').Contains(name)) continue;
            var eye = new V3(at.X, w.GroundAt(at.X, at.Z, 200, 400) + 1.62, at.Z);
            cam.LookAtFromPosition(eye.G, to.G);
            env.Sow(eye.X, eye.Z, true);
            for (var i = 0; i < 9; i++) { env.Frame(cam.Position, cam.Position, 0.03); await Frames(1); }
            await ToSignal(RenderingServer.Singleton, RenderingServer.SignalName.FramePostDraw);
            GetViewport().GetTexture().GetImage().SaveJpg($"{dir}/{name}.jpg", 0.9f);
            GD.Print($"снято {name}, прошло {Time.GetTicksMsec() / 1000.0:F1} с");
        }
        Exit();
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
