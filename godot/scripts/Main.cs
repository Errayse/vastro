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
        // Главный узел живёт и на паузе, иначе Esc не снял бы её.
        ProcessMode = ProcessModeEnum.Always;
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
        System.Runtime.GCSettings.LatencyMode = System.Runtime.GCLatencyMode.SustainedLowLatency;
        Hud.LoadFonts();
        prefs = args.Length > 0 ? new Prefs { Quality = (int)Enum.Parse<Quality>(Arg(args, "--q", "High")) } : Prefs.Load();
        var over = new CanvasLayer { Layer = 5 };
        over.AddChild(menu = new Menu(prefs, Apply));
        AddChild(over);
        if (args.Contains("--bot")) { _ = Trial(args); return; }
        if (args.Contains("--scene")) { _ = Scenes(args); return; }
        if (args.Contains("--flow")) prefs.Full = false;
        Apply();
        Home();
        if (args.Contains("--flow")) _ = Flow(Arg(args, "--out", "/tmp/flow"));
    }

    private Prefs prefs = null!;
    private Menu menu = null!;
    private Game? game;
    private bool loaded;

    private void Apply()
    {
        AudioServer.SetBusVolumeDb(0, Mathf.LinearToDb((float)Math.Max(prefs.Volume, 1e-4)));
        if (DisplayServer.GetName() == "headless") return;
        DisplayServer.WindowSetMode(prefs.Full ? DisplayServer.WindowMode.Fullscreen : DisplayServer.WindowMode.Windowed);
        DisplayServer.WindowSetVsyncMode(prefs.Vsync ? DisplayServer.VSyncMode.Enabled : DisplayServer.VSyncMode.Disabled);
        if (game != null) game.ShowFps = prefs.Fps;
    }

    private const string Help = "Мышь: огонь, правая кнопка: гарпун, Alt или боковая: прицел\nWASD, пробел дважды: прыжки, Shift: рывок, C: подкат\n1-4, колесо или X: оружие, R: перезарядка, F: действие";

    private void Home()
    {
        Input.MouseMode = Input.MouseModeEnum.Visible;
        menu.Open("ВАСТРО", "Пробный остров на Godot: Сады Отлива\n\n" + Help, true, ("Играть", () => _ = Play()), ("Выйти", () => GetTree().Quit()));
    }

    private async Task<Game> Build(uint seed)
    {
        menu.Open("Сады Отлива", "Остров поднимается из темноты…", false);
        await Frames(2);
        GetTree().Paused = false;
        if (game != null) { game.QueueFree(); await Frames(2); }
        if (!loaded)
        {
            Assets.Load();
            Sound.Load();
            loaded = true;
        }
        var t = Stopwatch.GetTimestamp();
        AddChild(game = new Game(prefs) { ShowFps = prefs.Fps });
        await game.Build(Db.Level("gardens"), seed);
        GD.Print($"остров {seed} собран за {Stopwatch.GetElapsedTime(t).TotalMilliseconds:F0} мс");
        game.Over += End;
        return game;
    }

    private async Task Play()
    {
        var g = await Build((uint)Random.Shared.Next(1, int.MaxValue));
        menu.Visible = false;
        Input.MouseMode = Input.MouseModeEnum.Captured;
        g.Playing = true;
    }

    private void End(bool win)
    {
        var s = game!.Sim;
        Input.MouseMode = Input.MouseModeEnum.Visible;
        menu.Open(win ? "Рассвет над Садами" : "Огонь погас", $"Время {(int)s.Age / 60}:{(int)s.Age % 60:00}, врагов погашено: {s.Kills}, маяков: {s.Charge.Count(c => c >= 1)} из 3", false, ("Ещё один остров", () => _ = Play()), ("В начало", Home));
    }

    private void Pause()
    {
        GetTree().Paused = true;
        Input.MouseMode = Input.MouseModeEnum.Visible;
        menu.Open("Пауза", Help, true, ("Продолжить", Resume), ("Новый остров", () => _ = Play()), ("Выйти из игры", () => GetTree().Quit()));
    }
    private void Resume()
    {
        menu.Visible = false;
        Input.MouseMode = Input.MouseModeEnum.Captured;
        GetTree().Paused = false;
    }
    public override void _Notification(int what)
    {
        if (what == NotificationApplicationFocusOut && game is { Playing: true, Bot: null } && !GetTree().Paused && prefs.Full && Input.MouseMode == Input.MouseModeEnum.Captured) Pause();
    }
    public override void _Input(InputEvent ev)
    {
        if (ev is not InputEventKey { Pressed: true, Echo: false, PhysicalKeycode: Godot.Key.Escape } || game is not { Playing: true, Bot: null }) return;
        if (GetTree().Paused) Resume();
        else Pause();
        GetViewport().SetInputAsHandled();
    }

    /// Бот играет сам, мы меряем каждый кадр: сколько занял расчёт и не вмешалась ли уборка памяти.
    private async Task Trial(string[] args)
    {
        var g = await Build(uint.Parse(Arg(args, "--seed", "7")));
        menu.Visible = false;
        g.Bot = new Bot();
        g.God = args.Contains("--god");
        g.Playing = true;
        var over = 0;
        g.Over += win => over = win ? 1 : -1;
        var limit = double.Parse(Arg(args, "--time", "600"));
        List<double> ms = [];
        int g0 = GC.CollectionCount(0), g2 = GC.CollectionCount(2), most = 0;
        var mem = GC.GetTotalAllocatedBytes();
        var pause = GC.GetTotalPauseDuration();
        var seen = pause;
        var full = 0;
        var phase = g.Sim.Phase;
        var spent = 0.0;
        while (over == 0 && spent < limit)
        {
            await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame);
            spent = g.Sim.Age;
            ms.Add(g.Spent - g.Parts[0]);
            if (GC.GetTotalPauseDuration() is var now && now != seen) { GD.Print($"{spent:F0} с: уборка памяти {(now - seen).TotalMilliseconds:F1} мс, поколение {(GC.CollectionCount(2) > g2 + full ? 2 : GC.CollectionCount(1))}"); seen = now; full = GC.CollectionCount(2) - g2; }
            if (g.Spent > 6) GD.Print($"{spent:F1} с: кадр {g.Spent:F1} мс (бот {g.Parts[0]:F1}, оружие {g.Parts[1]:F1}, правила {g.Parts[2]:F1}, опасности {g.Parts[3]:F1}, картинка {g.Parts[4]:F1})");
            most = Math.Max(most, g.Sim.Foes.Count);
            if (g.Sim.Phase != phase) GD.Print($"{spent:F0} с: {phase = g.Sim.Phase}, погашено {g.Sim.Kills}, здоровье {g.Hp:F0}");
        }
        ms.Sort();
        GD.Print($"итог: {(over == 1 ? "победа" : over == -1 ? "гибель" : "время вышло")}, {g.Sim.Age:F0} с, погашено {g.Sim.Kills}, маяки {string.Join("/", g.Sim.Charge.Select(c => c.ToString("F2")))}, врагов сразу до {most}, уровень {g.Sim.Level}");
        GD.Print($"кадров {ms.Count}: обычный {ms[ms.Count / 2]:F2} мс, 99% быстрее {ms[(int)(ms.Count * 0.99)]:F2}, 99.9% {ms[(int)(ms.Count * 0.999)]:F2}, самый долгий {ms[^1]:F2}");
        GD.Print($"память: {(GC.GetTotalAllocatedBytes() - mem) / 1024.0 / ms.Count:F1} КБ на кадр, уборок {GC.CollectionCount(0) - g0}, полных {GC.CollectionCount(2) - g2}, пауз всего {(GC.GetTotalPauseDuration() - pause).TotalMilliseconds:F1} мс");
        Exit();
    }

    /// Проходит путь игрока настоящими клавишами и мышью: меню, игра, стрельба, пауза.
    private async Task Flow(string dir)
    {
        System.IO.Directory.CreateDirectory(dir);
        async Task Shot(string name)
        {
            await Frames(3);
            if (DisplayServer.GetName() != "headless") GetViewport().GetTexture().GetImage().SaveJpg($"{dir}/{name}.jpg", 0.92f);
        }
        void Press(Godot.Key k, bool down) => Input.ParseInputEvent(new InputEventKey { PhysicalKeycode = k, Keycode = k, Pressed = down });
        void Say(string what, bool ok) => GD.Print($"{(ok ? "да " : "НЕТ")} {what}");
        void Click(string text) => menu.FindChildren("*", "Button", true, false).OfType<Button>().First(b => b.Text == text && !b.IsQueuedForDeletion()).EmitSignal(BaseButton.SignalName.Pressed);
        await Shot("menu");
        Click("Играть");
        while (game is not { Playing: true }) await Frames(1);
        var g = game!;
        g.God = true;
        await Frames(20);
        var at = g.Body.P;
        Press(Godot.Key.W, true);
        await Frames(20);
        Press(Godot.Key.W, false);
        Say($"идёт по W: {(g.Body.P - at).Len:F1} м", (g.Body.P - at).Len > 1);
        var yaw = g.Body.Yaw;
        Input.ParseInputEvent(new InputEventMouseMotion { Relative = new(200, 0), Position = new(300, 200) });
        await Frames(3);
        Say($"мышь поворачивает: {g.Body.Yaw - yaw:F2}", Math.Abs(g.Body.Yaw - yaw) > 0.05);
        Press(Godot.Key.Key2, true);
        await Frames(2);
        Press(Godot.Key.Key2, false);
        await Frames(20);
        Say($"оружие по цифре: {g.Cur}", g.Cur == 1);
        var had = g.Ammo;
        Input.ParseInputEvent(new InputEventMouseButton { ButtonIndex = MouseButton.Left, Pressed = true, Position = new(300, 200) });
        await Frames(20);
        Input.ParseInputEvent(new InputEventMouseButton { ButtonIndex = MouseButton.Left, Pressed = false, Position = new(300, 200) });
        Say($"стреляет: {had} и {g.Ammo}", g.Ammo < had);
        Press(Godot.Key.Escape, true);
        Press(Godot.Key.Escape, false);
        await Shot("pause");
        var age = g.Sim.Age;
        await Frames(5);
        Say("пауза держит игру", GetTree().Paused && menu.Visible && g.Sim.Age == age);
        Press(Godot.Key.Escape, true);
        Press(Godot.Key.Escape, false);
        await Frames(5);
        Say("Esc снимает паузу", !GetTree().Paused && !menu.Visible && g.Sim.Age > age);
        End(true);
        await Shot("end");
        Click("Ещё один остров");
        while (game == g || game is not { Playing: true }) await Frames(1);
        await Frames(5);
        Say("новый остров после победы", game!.Sim.Age > 0 && !menu.Visible);
        Exit();
    }

    /// Постановочные снимки: оружие в руках, враги рядом.
    private async Task Scenes(string[] args)
    {
        var dir = Arg(args, "--out", "/tmp/scene");
        System.IO.Directory.CreateDirectory(dir);
        var g = await Build(uint.Parse(Arg(args, "--seed", "7")));
        menu.Visible = false;
        g.Playing = true;
        g.God = true;
        foreach (var name in Arg(args, "--shot", "revolver,smg,shotgun,match").Split(','))
        {
            await g.Stage(name, async () =>
            {
                await ToSignal(RenderingServer.Singleton, RenderingServer.SignalName.FramePostDraw);
                GetViewport().GetTexture().GetImage().SaveJpg($"{dir}/{name}.jpg", 0.92f);
                GD.Print($"снято {name}, прошло {Time.GetTicksMsec() / 1000.0:F1} с");
            });
        }
        Exit();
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
