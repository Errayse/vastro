using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using Godot;
using static Vastro.U;

namespace Vastro;

/// Один рейс: игрок, оружие и всё, что связывает правила с картинкой и звуком.
public partial class Game : Node3D
{
    public static readonly string[] Rack = ["revolver", "smg", "shotgun", "match"];
    private const double Step = 1.0 / 30;

    public Sim Sim = null!;
    public Body Body = null!;
    public Camera3D Cam = null!;
    public Env Env = null!;
    public bool Playing, ShowFps = true, God;
    public Bot? Bot;
    public event Action<bool>? Over;
    private readonly Prefs prefs;
    private World world = null!;
    private Hands hands = null!;
    private Fx fx = null!;
    private Foes foes = null!;
    private Hud hud = null!;
    private readonly Sound sound = new();
    private MultiMesh drops = null!;
    private static readonly Random R = Random.Shared;

    // Игрок
    public double Hp = 120, MaxHp = 120, Shield;
    private double dmgMul = 1, chipT, hurtFx, deadT, flashFx, shieldT, rush;
    private bool dead;
    // Оружие
    public int Cur;
    private readonly int[] ammo = [8, 44, 6, 1];
    private double fireT, reloadT, bloom, comboT, cutT = -1;
    private int combo;
    private bool cutHeavy;
    private readonly Recoil recoil = new();
    // Камера
    private double punchX, punchY, punchVx, punchVy, trauma, dip, tilt, fov, freeze;
    private double mouseX, mouseY, swX, swY;
    private double acc, clock, fpsT, worst;
    private int frames;
    private bool jumpHit, dashHit, slideHit, hookHit, fireHit, reloadHit, useHit;
    private int pick = -1;
    private readonly HashSet<int> opened = [];

    public WeaponDef Gun => Db.Game.Weapons[Rack[Cur]];
    public bool Blade => Gun.Kind == "melee";
    public int Ammo => ammo[Cur];
    public double Sight => hands.Sight;
    public double Spread => (Gun.Spread + bloom) * (1 - 0.62 * hands.Sight);
    public double ReloadK => reloadT > 0 ? 1 - reloadT / Gun.Reload : 0;
    public bool HookReady { get; private set; }
    private double hookLook;
    public string UseText { get; private set; } = "";
    public string PaceText { get; private set; } = "";

    public Game(Prefs p)
    {
        prefs = p;
        ProcessMode = ProcessModeEnum.Pausable;
        fov = p.Fov;
    }

    /// Собирает остров. Земля считается в других потоках, сцена на главном.
    public async Task Build(Level level, uint seed)
    {
        world = await Task.Run(() => new World(seed, level));
        Assets.Lit.Clear();
        AddChild(Env = new Env(world, (Quality)prefs.Quality));
        AddChild(Cam = new Camera3D { KeepAspect = Camera3D.KeepAspectEnum.Height, Near = 0.04f, Far = 2400, Current = true });
        Cam.AddChild(hands = new Hands(world.Biome));
        AddChild(fx = new Fx());
        AddChild(foes = new Foes(world.Biome));
        AddChild(sound);
        var ui = new CanvasLayer { Layer = 1 };
        ui.AddChild(hud = new Hud { G = this });
        AddChild(ui);
        drops = new MultiMesh { TransformFormat = MultiMesh.TransformFormatEnum.Transform3D, Mesh = Assets.Model("crystal").Mesh, InstanceCount = 40, VisibleInstanceCount = 0, CustomAabb = new Aabb(Vector3.One * -2000, Vector3.One * 4000) };
        AddChild(new MultiMeshInstance3D { Multimesh = drops, MaterialOverride = Assets.Prop("crystal", world.Biome) });

        Sim = new Sim(world, (int)seed);
        Body = new Body(world);
        var s = world.Spawn;
        // Выходим из трамвая лицом к ближайшему маяку.
        var b = Sim.Beacons.OrderBy(q => Fast(q.X - s.X, q.Z - s.Z)).First();
        Body.Place(s + new V3(0, 0.1, 0), Math.Atan2(b.X - s.X, b.Z - s.Z));
        Wire();
        Env.Sow(s.X, s.Z, true);
        await Warm();
        hud.Note(world.Biome.Name, world.Biome.Subtitle, 5);
        foreach (var l in new[] { "amb_wind", "music_calm" }) sound.Loop(l, l == "amb_wind" ? 0.5 : 0.75);
    }

    /// Всё, что появится в бою, рисуется один раз под заставкой: шейдеры собраны до первого выстрела.
    private async Task Warm()
    {
        var at = Body.EyePos + new V3(Math.Sin(Body.Yaw), 0, Math.Cos(Body.Yaw)) * 9;
        foreach (var t in new[] { "shade", "moth", "crab", "jelly", "mothqueen" })
        {
            var e = Sim.Spawn(t, at.X, at.Z, false);
            e.State = Es.Move;
            e.Age = 1;
        }
        Env.SetGate(1);
        Env.SetBeacon(0, 1);
        Env.SetTide(world.TideY);
        Sim.Drops.Add(new(at, 0));
        for (var i = 0; i < 8; i++)
        {
            Cur = i % Rack.Length;
            hands.Take(Rack[Cur]);
            hands.Shot(1, 0xffffff);
            if (Blade) hands.Swing(0, 0.1);
            fx.Boom(at, 3, 0xff8a3c);
            fx.Line(Body.EyePos, at, 0xffffff, 0.05, 1);
            fx.Impact(at, Vector3.Up, 0xffffff, false);
            fx.Tele(new Tele { P = at, R = 3, Delay = 1, T = 0.5, Color = 0xff6fe0 });
            for (var s = 0; s < 6; s++) fx.Spot(at, 0xffffff, 0.3, s);
            Draw(0.03, 1);
            await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame);
        }
        Cur = 0;
        hands.Take(Rack[0]);
        Sim.Foes.Clear();
        Sim.Drops.Clear();
        Env.SetGate(0);
        Env.SetBeacon(0, 0);
        dip = trauma = 0;
        GC.Collect();
    }

    private void Wire()
    {
        Sim.Died += (e, mine) =>
        {
            var c = e.Center;
            var big = e.Def.Boss || e.Type == "crab";
            fx.Burst(c, big ? 40 : 16, 0xffffff, e.Def.Color, big ? 13 : 9, 0.07, 0.6, Fx.Streak, 1, new V3(0, 2, 0), 12);
            fx.Burst(c, big ? 12 : 5, e.Def.Color, 0x2a2438, 2, big ? 1.1 : 0.55, 0.9, Fx.Puff, 0.35, new V3(0, 0.6, 0), -0.5, 2, 0.6);
            fx.Burst(c, 1, e.Def.Color, e.Def.Color, 0, big ? 2.5 : 1.3, 0.14, Fx.Glow);
            fx.Light(c, e.Def.Color, big ? 6 : 2.5, 0.25);
            if (e.Def.Boss)
            {
                sound.Play("boss_death");
                fx.Boom(c, 9, 0xff6fe0);
                trauma = 1;
                flashFx = 1;
            }
            else sound.Play(big ? "enemy_death_big" : "enemy_death_small", 0.9, 1, 0.1, c);
            if (mine)
            {
                hud.Hit(false, true);
                sound.Play("kill", 0.45, 1, 0.05, null, 0.05);
            }
        };
        Sim.Hurt += (e, dmg, crit) => { e.Flash = Math.Min(1.4, e.Flash + 0.9); hud.Number(e, dmg, crit); };
        Sim.Cue += (s, p) => sound.Play(s, 0.9, 1, 0.08, s is "tide_rise" or "tide_fall" or "boss_roar" ? null : p, 0.06);
        Sim.Levelled += () =>
        {
            dmgMul += 0.06;
            MaxHp += 4;
            Hp = Math.Min(MaxHp, Hp + MaxHp * 0.35);
            sound.Play("heal", 0.7);
            hud.Note($"Уровень {Sim.Level}", "Урон +6%, здоровье +4", 2.2);
        };
        Sim.Lit += i =>
        {
            var b = Sim.Beacons[i];
            sound.Play("beacon_done");
            hud.Note("Маяк горит", Sim.Charge.Count(c => c >= 1) is var n && n < 3 ? $"Осталось: {3 - n}" : "", 3.5);
            fx.Wave(new(b.X, b.Y + 0.6, b.Z), 30, 0xffb060);
            fx.Light(new(b.X, b.Y + 7, b.Z), 0xffb060, 12, 1.2, 50);
            flashFx = 0.7;
            trauma = Math.Max(trauma, 0.6);
            Heal(MaxHp * 0.4);
        };
        Sim.Turned += p =>
        {
            if (p == Phase.Gate) hud.Note("Врата открыты", "Мать Моли ждёт в круге", 5);
            if (p == Phase.Boss) { hud.Note("Мать Моли", "Она пришла на свет", 4); sound.Play("boss_intro"); }
            if (p == Phase.Depart) { Env.Ignite(); hud.Note("Остров свободен", "Трамвай ждёт", 6); sound.Play("tram_arrive"); }
            if (p == Phase.Done) { Playing = false; Over?.Invoke(true); }
        };
    }

    private void Heal(double v)
    {
        if (Hp >= MaxHp) return;
        Hp = Math.Min(MaxHp, Hp + v);
    }

    // ------------------------------------------------------------ ввод

    public override void _UnhandledInput(InputEvent ev)
    {
        if (!Playing) return;
        if (ev is InputEventMouseMotion m && Input.MouseMode == Input.MouseModeEnum.Captured)
        {
            mouseX += m.Relative.X;
            mouseY += m.Relative.Y;
        }
        else if (ev is InputEventMouseButton { Pressed: true } b)
        {
            if (b.ButtonIndex == MouseButton.Left) fireHit = true;
            if (b.ButtonIndex == MouseButton.Right) hookHit = true;
            if (b.ButtonIndex == MouseButton.WheelUp) pick = (Cur + Rack.Length - 1) % Rack.Length;
            if (b.ButtonIndex == MouseButton.WheelDown) pick = (Cur + 1) % Rack.Length;
        }
        else if (ev is InputEventKey { Pressed: true, Echo: false } k)
        {
            switch (k.PhysicalKeycode)
            {
                case Godot.Key.Space: jumpHit = true; break;
                case Godot.Key.Shift: dashHit = true; break;
                case Godot.Key.C or Godot.Key.Ctrl: slideHit = true; break;
                case Godot.Key.R: reloadHit = true; break;
                case Godot.Key.F or Godot.Key.E: useHit = true; break;
                case Godot.Key.X or Godot.Key.Q: pick = (Cur + 1) % Rack.Length; break;
                case >= Godot.Key.Key1 and <= Godot.Key.Key4: pick = (int)(k.PhysicalKeycode - Godot.Key.Key1); break;
            }
        }
    }
    private Keys ReadKeys()
    {
        static double D(Godot.Key a) => Input.IsPhysicalKeyPressed(a) ? 1 : 0;
        var k = new Keys
        {
            Fwd = D(Godot.Key.W) - D(Godot.Key.S), Side = D(Godot.Key.D) - D(Godot.Key.A), Jump = jumpHit, Dash = dashHit, SlideHit = slideHit, Slide = D(Godot.Key.C) + D(Godot.Key.Ctrl) > 0,
            Hook = Input.IsMouseButtonPressed(MouseButton.Right), HookHit = hookHit, Fire = Input.IsMouseButtonPressed(MouseButton.Left), FireHit = fireHit,
            Aim = Input.IsMouseButtonPressed(MouseButton.Xbutton1) || Input.IsPhysicalKeyPressed(Godot.Key.Alt), Reload = reloadHit, Use = useHit, Pick = pick,
        };
        jumpHit = dashHit = slideHit = hookHit = fireHit = reloadHit = useHit = false;
        pick = -1;
        return k;
    }

    // ------------------------------------------------------------ кадр

    /// Сколько миллисекунд занял расчёт последнего кадра.
    public double Spent { get; private set; }
    /// Куда ушло время: бот, движение и оружие, правила, опасности, картинка.
    public readonly double[] Parts = new double[5];
    private long lap;
    private void Lap(int i)
    {
        var now = Stopwatch.GetTimestamp();
        Parts[i] = (now - lap) * 1000.0 / Stopwatch.Frequency;
        lap = now;
    }
    public override void _Process(double real)
    {
        var from = Stopwatch.GetTimestamp();
        lap = from;
        Think(real);
        Spent = Stopwatch.GetElapsedTime(from).TotalMilliseconds;
    }
    private void Think(double real)
    {
        if (Sim == null || !Playing) return;
        frames++;
        fpsT += real;
        worst = Math.Max(worst, real);
        if (fpsT > 0.5)
        {
            PaceText = $"{frames / fpsT:0} к/с, самый долгий {worst * 1000:0.0} мс";
            frames = 0;
            fpsT = worst = 0;
        }
        var dt = Math.Min(real, 0.05);
        // Короткая остановка на тяжёлом ударе.
        if (freeze > 0) { freeze -= real; dt *= 0.12; }
        clock += dt;
        var k = Bot != null ? Bot.Think(this, dt) : ReadKeys();
        Lap(0);
        Turn(dt);
        if (!dead)
        {
            Shoot(dt, k);
            Body.Update(dt, k);
            Answer();
            Interact(k.Use);
        }
        else if ((deadT += real) > 2.4) { Playing = false; Over?.Invoke(false); return; }

        Lap(1);
        Sim.Hero = Body.P;
        Sim.HeroV = Body.V;
        Sim.HeroUp = !dead;
        acc = Math.Min(acc + dt, 0.2);
        while (acc >= Step)
        {
            acc -= Step;
            Sim.Tick(Step);
            if (!Playing) return;
        }
        Lap(2);
        Dangers(dt);
        Lap(3);
        Draw(dt, acc / Step);
        Lap(4);
    }

    private void Turn(double dt)
    {
        var sens = 0.0021 * prefs.Sens * (1 - 0.35 * hands.Sight);
        Body.Yaw -= mouseX * sens;
        var up = recoil.Absorb(-mouseY * sens);
        Body.Pitch = Clamp(Body.Pitch + up, -1.54, 1.54);
        swX = mouseX / Math.Max(dt * 60, 0.2);
        swY = mouseY / Math.Max(dt * 60, 0.2);
        mouseX = mouseY = 0;
        recoil.Update(dt);
        Body.KickX = recoil.X;
        Body.KickY = recoil.Y;
    }

    private void Answer()
    {
        foreach (var (what, speed) in Body.Events)
        {
            switch (what)
            {
                case Did.Jump: sound.Play("jump", 0.6); break;
                case Did.AirJump:
                    sound.Play("jump_double", 0.6);
                    fx.Burst(Body.P, 12, 0xfff0c0, 0x8ff0e0, 4, 0.12, 0.4, Fx.Glow, 1, default, 0, 4);
                    break;
                case Did.Land:
                    dip = Math.Min(0.32, speed * 0.012);
                    sound.Play("land", Clamp(speed / 22, 0.15, 0.9));
                    if (speed > 10) fx.Burst(Body.P + new V3(0, 0.15, 0), 9, 0x9a9088, 0x6a6460, 3, 0.4, 0.7, Fx.Puff, 0, default, 0, 3, 0.8);
                    break;
                case Did.Dash: sound.Play("dash", 0.8); trauma = Math.Max(trauma, 0.15); break;
                case Did.Slide: sound.Play("dash", 0.4, 0.8); break;
                case Did.Pad:
                    sound.Play("jumppad");
                    fx.Burst(Body.P, 18, 0xffffff, world.Biome.Mote, 9, 0.08, 0.5, Fx.Streak);
                    break;
                case Did.Step:
                    var wet = Body.P.Y < Sim.Tide;
                    sound.Play(wet ? $"splash_{R.Next(1, 3)}" : $"footstep_{R.Next(1, 4)}", wet ? 0.5 : 0.32, 1, 0.1);
                    break;
                case Did.Fall: Harm(15, Body.P, 0, true); hud.Note("Бездна вернула вас", "", 2); break;
                case Did.HookEnd: break;
            }
        }
        Body.Events.Clear();
        sound.Loop("slide_loop", Body.Sliding && Body.Grounded ? 0.5 : 0);
    }

    private void Interact(bool use)
    {
        UseText = "";
        var p = Body.P;
        for (var i = 0; i < 3; i++)
        {
            var b = Sim.Beacons[i];
            if (Sim.Phase != Phase.Beacons || Sim.Active >= 0 || Sim.Charge[i] >= 1 || Fast(b.X - p.X, b.Z - p.Z) > 5) continue;
            UseText = "F  Разжечь маяк";
            if (use) Sim.Kindle(i);
            return;
        }
        if (Sim.Phase == Phase.Gate && Fast(world.Arena.X - p.X, world.Arena.Z - p.Z) < 4.6)
        {
            UseText = "F  Позвать Мать Моли";
            if (use) Sim.CallBoss();
            return;
        }
        if (Sim.Phase == Phase.Depart && Fast(world.Spawn.X - p.X, world.Spawn.Z - p.Z) < 9)
        {
            UseText = "F  Уехать";
            if (use) Sim.Leave();
            return;
        }
        foreach (var q in world.Pois)
        {
            if (q.Kind != "chest" || opened.Contains(q.Id) || Fast(q.X - p.X, q.Z - p.Z) > 3 || Math.Abs(q.Y - p.Y) > 3) continue;
            UseText = "F  Открыть сундук: здоровье и урон +8%";
            if (!use) return;
            opened.Add(q.Id);
            dmgMul += 0.08;
            Heal(60);
            sound.Play("chest_open");
            var c = new V3(q.X, q.Y + 0.8, q.Z);
            fx.Burst(c, 26, 0xffffff, 0xffc46a, 7, 0.07, 0.8, Fx.Streak, 1, new V3(0, 4, 0), 10);
            fx.Light(c, 0xffc46a, 5, 0.6);
            Env.PoiMeshes[q.Id].Visible = false;
            return;
        }
        for (var i = Sim.Drops.Count - 1; i >= 0; i--)
        {
            var d = Sim.Drops[i].P;
            if ((d - p).Len > 2.6) continue;
            Sim.Drops.RemoveAt(i);
            Heal(22);
            sound.Play("pickup_spark", 0.7, 1, 0.1);
            fx.Burst(d, 10, 0xffffff, 0x8ffff0, 4, 0.06, 0.4, Fx.Streak);
        }
    }

    // ------------------------------------------------------------ оружие

    private void Shoot(double dt, in Keys k)
    {
        fireT -= dt;
        comboT -= dt;
        bloom = Damp(bloom, 0, 9, dt);
        if (comboT <= 0) combo = 0;
        if (k.Pick >= 0 && k.Pick != Cur && (Bot == null || k.Pick < Rack.Length))
        {
            Cur = k.Pick;
            reloadT = 0;
            fireT = 0.28;
            cutT = -1;
            hands.Take(Rack[Cur]);
            sound.Play("weapon_swap", 0.6);
        }
        if (k.HookHit && Body.HookCd <= 0 && !Body.Hooked) Harpoon();
        if ((hookLook -= dt) <= 0)
        {
            hookLook = 0.09;
            HookReady = Body.HookCd <= 0 && !Body.Hooked && Target(52, 0.35) != null;
        }
        if (cutT >= 0 && (cutT -= dt) < 0) Cut();
        var gun = Gun;
        if (Blade)
        {
            if (k.Fire && fireT <= 0) Slash();
            return;
        }
        if (reloadT > 0)
        {
            if ((reloadT -= dt) <= 0)
            {
                ammo[Cur] = gun.Mag;
                sound.Play("reload_end", 0.7);
            }
            return;
        }
        if ((k.Reload && Ammo < gun.Mag || Ammo <= 0) && fireT <= 0.05)
        {
            reloadT = gun.Reload;
            sound.Play("reload_start", 0.7);
            return;
        }
        if (fireT <= 0 && (gun.Auto ? k.Fire : k.FireHit || k.Fire && Bot != null)) Fire(gun);
    }

    private V3 Jitter(V3 d, double spread)
    {
        double a = R.NextDouble() * Tau, r = Math.Sqrt(R.NextDouble()) * spread;
        var up = Math.Abs(d.Y) > 0.95 ? new V3(1, 0, 0) : new V3(0, 1, 0);
        var x = new V3(d.Y * up.Z - d.Z * up.Y, d.Z * up.X - d.X * up.Z, d.X * up.Y - d.Y * up.X).Norm();
        var y = new V3(x.Y * d.Z - x.Z * d.Y, x.Z * d.X - x.X * d.Z, x.X * d.Y - x.Y * d.X);
        return (d + x * (Math.Cos(a) * r) + y * (Math.Sin(a) * r)).Norm();
    }
    private float zoom = 1;
    private V3 MuzzleAt()
    {
        var m = hands.Muzzle;
        return V3.From(Cam.GlobalTransform * new Vector3(m.X * zoom, m.Y * zoom, m.Z));
    }

    private void Fire(WeaponDef gun)
    {
        ammo[Cur]--;
        fireT = 60 / gun.Rpm;
        var eye = Body.EyePos;
        var look = Body.Look;
        var from = MuzzleAt();
        for (var i = 0; i < gun.Pellets; i++)
        {
            var d = Jitter(look, Spread);
            var end = Ray(eye, d, gun);
            fx.Line(from, end, gun.Color, 0.022, 0.06, gun.Pellets > 1 ? 1.4 : 2.6);
        }
        hands.Shot(gun.Kick, gun.Color);
        recoil.Shot(gun, 1 - 0.4 * hands.Sight);
        punchVx += (R.NextDouble() - 0.5) * gun.Kick * 0.9;
        punchVy += gun.Kick * 0.9;
        trauma = Math.Min(1, trauma + gun.Kick * 0.11);
        bloom = Math.Min(0.05, bloom + gun.Kick * (gun.Auto ? 0.0032 : 0.004));
        sound.Shot(gun.Id, gun.Kick);
        if (ammo[Cur] > 0 && ammo[Cur] <= Math.Max(2, gun.Mag * 0.25)) sound.Play("ammo_low", 0.5, 1.35 - 0.35 * ammo[Cur] / (gun.Mag * 0.25), 0, null, 0.05);
        fx.Light(from, gun.Color, 3 + gun.Kick * 2, 0.07, 12);
        var push = look * 1.6 + Body.V * 0.8;
        fx.Burst(from, gun.Auto && gun.Pellets == 1 ? 1 : 4, 0xc8c2bc, 0x8d8790, 0.5, 0.1, 0.55, Fx.Puff, 0, push, -0.7, 2, 0.5);
        fx.Burst(from, gun.Kick > 0.5 ? 7 : 2, 0xffffff, gun.Color, 3, 0.02, 0.2, Fx.Streak, 1, look * 9 + Body.V, 9);
        if (gun.Id != "revolver")
        {
            var side = eye + Body.Right * 0.24 + look * 0.45 - new V3(0, 0.16, 0);
            fx.Burst(side, 1, gun.Id == "shotgun" ? 0xff7a5c : 0xffc46a, 0xffc46a, 0.4, 0.02, 0.7, Fx.Orb, 0, Body.Right * 2.6 + new V3(0, 2.4, 0) + Body.V, 12, 0.2);
            sound.Play($"casing_{R.Next(1, 3)}", 0.16, 1, 0.12, null, 0.12);
        }
        if (gun.Id == "shotgun" && !Body.Grounded) Body.V -= new V3(look.X * 4.5, look.Y * 5.5, look.Z * 4.5);
    }

    private static double? RaySphere(V3 o, V3 d, V3 c, double r)
    {
        var q = c - o;
        var t = q.Dot(d);
        var s = q.Dot(q) - t * t;
        if (s > r * r) return null;
        var h = Math.Sqrt(r * r - s);
        return t + h < 0 ? null : Math.Max(0, t - h);
    }
    private static double? RayFoe(V3 o, V3 d, Foe e, double pad, out bool weak)
    {
        weak = false;
        if (!e.Plated(o) && RaySphere(o, d, e.Weak, e.Def.Weak.R * e.Scale + pad) is { } w) { weak = true; return w; }
        var r = e.Def.R * e.Scale + pad;
        if (e.Def.Flying) return RaySphere(o, d, e.P, r);
        // Стоячая капсула из трёх шаров: для наших врагов этого хватает.
        double? best = null;
        var tall = Math.Max(0, e.Def.H * e.Scale - e.Def.R * e.Scale);
        for (var i = 0; i < 3; i++)
            if (RaySphere(o, d, new V3(e.P.X, e.P.Y + Math.Min(e.Def.R * e.Scale, e.Def.H * 0.5) + (tall - e.Def.R * e.Scale * 0.5) * i / 2.0, e.P.Z), r) is { } t && (best == null || t < best)) best = t;
        return best;
    }

    private V3 Ray(V3 o, V3 d, WeaponDef gun)
    {
        var wall = world.Raycast(o, d, gun.Range);
        var max = wall?.T ?? gun.Range;
        Foe? hit = null;
        var weak = false;
        foreach (var e in Sim.Foes)
        {
            if (e.Dead || RayFoe(o, d, e, gun.Pellets > 1 ? 0.05 : 0.14, out var w) is not { } t || t >= max) continue;
            max = t;
            hit = e;
            weak = w;
        }
        var end = o + d * max;
        if (hit != null)
        {
            var fall = Lerp(1, 0.45, Clamp01((max - gun.Falloff) / Math.Max(1, gun.Range - gun.Falloff)));
            fx.Impact(end, (d * -1).G, weak ? 0xffe08a : hit.Def.Color, true);
            Strike(hit, gun, fall, weak, end, d);
        }
        else if (wall is { } n)
        {
            var normal = new Vector3((float)n.Nx, (float)n.Ny, (float)n.Nz);
            fx.Impact(end, normal, gun.Color, false);
            fx.Mark(end, normal, 0.12 + gun.Kick * 0.1);
        }
        return end;
    }

    private void Strike(Foe e, WeaponDef gun, double mul, bool weak, V3 p, V3 dir)
    {
        // Канонир бьёт на десятую часть сильнее.
        var dmg = gun.Dmg * mul * 1.1 * dmgMul;
        Sim.Push(e, dir.X, dir.Z, Math.Min(6, gun.Kick * 2.2));
        if (e.Plated(Body.P))
        {
            sound.Play("crab_block", 0.8, 1, 0.12, p, 0.06);
            fx.Burst(p, 5, 0xffffff, 0x8ff0e0, 7, 0.05, 0.25, Fx.Streak, 1, default, 10);
            Sim.Damage(e, dmg * 0.12, false);
            if (Blade) hands.Struck(0.8, true);
            return;
        }
        var crit = weak || R.NextDouble() < gun.Crit;
        hud.Hit(crit, false);
        sound.Play(crit ? "hit_crit" : "hit", crit ? 0.7 : 0.55, 1, 0.08, null, 0.03);
        Sim.Damage(e, dmg * (crit ? 2 : 1), crit);
    }

    private void Slash()
    {
        var gun = Gun;
        fireT = 60 / gun.Rpm;
        combo++;
        comboT = 1.1;
        cutHeavy = combo % 3 == 0;
        var eye = Body.EyePos;
        var look = Body.Look;
        hands.Swing(combo - 1, Math.Min(0.42, 58 / gun.Rpm));
        sound.Play("shot_match", 0.8, cutHeavy ? 0.85 : 1, 0.08);
        Foe? near = null;
        var best = 9.0;
        foreach (var e in Sim.Foes) if (!e.Dead && RaySphere(eye, look, e.Center, e.Def.R + 1.1) is { } t && t < best && world.Clear(eye, e.Center)) { best = t; near = e; }
        var wait = 0.07;
        if (near != null && best > gun.Range * 0.7)
        {
            // Рывок к врагу: клинок догоняет сам.
            var pull = Clamp(best * 3.6, 12, 22);
            wait = Clamp((best - gun.Range * 0.7) / (pull * 0.8), wait, 0.26);
            Body.V.X = look.X * pull;
            Body.V.Z = look.Z * pull;
            if (look.Y > 0.15 || !Body.Grounded) Body.V.Y = Math.Max(Body.V.Y, look.Y * pull + 2);
        }
        cutT = wait;
    }
    private void Cut()
    {
        var gun = Gun;
        if (!Blade) return;
        var eye = Body.EyePos;
        var look = Body.Look;
        var hits = 0;
        foreach (var e in Sim.Foes.ToArray())
        {
            var to = e.Center - eye;
            var d = Math.Max(to.Len, 1e-6);
            if (e.Dead || d - e.Def.R > gun.Range || hits > gun.Pierce) continue;
            if (Math.Acos(Clamp(to.Dot(look) / d, -1, 1)) > gun.Spread + Math.Atan2(e.Def.R, d) || !world.Clear(eye, e.Center)) continue;
            hits++;
            var p = eye + to * ((d - e.Def.R * 0.7) / d);
            fx.Impact(p, (look * -1).G, gun.Color, true);
            fx.Burst(p, 8, 0xffffff, gun.Color, 9, 0.05, 0.3, Fx.Streak, 1, Body.Right * (combo % 2 == 0 ? 7 : -7), 8);
            if (cutHeavy) Sim.Ignite(e, gun.Dmg);
            Strike(e, gun, 1, false, p, look);
        }
        if (hits > 0)
        {
            Shield = Math.Min(60, Shield + Math.Min(3, hits) * (1 + gun.Dmg * 0.055));
            shieldT = 5;
            sound.Play("blade_hit", cutHeavy ? 1 : 0.75, 1.1, 0.06, null, 0.04);
            trauma = Math.Min(1, trauma + (cutHeavy ? 0.4 : 0.16));
            hands.Struck(cutHeavy ? 1 : 0.5, false);
            freeze = cutHeavy ? 0.055 : 0.03;
        }
        else if (world.Raycast(eye, look, gun.Range * 0.75) is { } w)
        {
            var p = eye + look * w.T;
            fx.Impact(p, new((float)w.Nx, (float)w.Ny, (float)w.Nz), gun.Color, false);
            fx.Burst(p, 10, 0xffffff, 0xffb060, 8, 0.03, 0.3, Fx.Streak, 1, default, 14);
            sound.Play("crab_block", 0.6, 1.2, 0.1, null, 0.05);
            hands.Struck(0.7, true);
        }
        if (!cutHeavy) return;
        var c = eye + look * (gun.Range * 0.6);
        c.Y = Math.Max(c.Y - 0.7, Body.P.Y + 0.4);
        fx.Boom(c, gun.Aoe, 0xff7a2e);
        sound.Play("explosion", 0.6, 1.1);
        Sim.Explode(c, gun.Aoe, gun.Dmg * 0.6 * dmgMul, 8, true);
    }

    // ------------------------------------------------------------ гарпун

    private (V3 P, int Foe, double T)? Target(double max, double pad)
    {
        var eye = Body.EyePos;
        var d = Body.Look;
        var wall = world.Raycast(eye, d, max);
        var t = wall?.T ?? max;
        Foe? foe = null;
        foreach (var e in Sim.Foes) if (!e.Dead && RayFoe(eye, d, e, pad, out _) is { } q && q < t) { t = q; foe = e; }
        if (foe != null) return (foe.Center, foe.Id, t);
        return wall == null ? null : (eye + d * t, -1, t);
    }
    private void Harpoon()
    {
        sound.Play("grapple_fire");
        hands.Toss();
        if (Target(52, 0.35) is not { } h) { Body.HookCd = 0.4; return; }
        Body.StartHook(h.P, h.Foe, h.T);
        fx.Burst(h.P, 8, 0xffffff, 0x7cf0dc, 6, 0.06, 0.3, Fx.Streak);
        sound.Play("grapple_attach", 0.8, 1, 0.05, h.P);
    }

    // ------------------------------------------------------------ опасности

    public void Harm(double dmg, V3 from, double knock, bool force = false)
    {
        if (dead || dmg <= 0 || !force && Body.Invuln > 0) return;
        var soak = Math.Min(Shield, dmg);
        Shield -= soak;
        if (!God) Hp -= dmg - soak;
        Body.Invuln = Math.Max(Body.Invuln, 0.45);
        hurtFx = Math.Min(1, hurtFx + 0.35 + dmg / MaxHp);
        trauma = Math.Min(1, trauma + Clamp(dmg / 40, 0.25, 0.8));
        hands.Flinch(Clamp(dmg / 25, 0.4, 1.4));
        sound.Play("hurt", 0.9, 1, 0.1);
        double dx = from.X - Body.P.X, dz = from.Z - Body.P.Z, l = Math.Max(Fast(dx, dz), 1e-6);
        hud.Pain(Math.Atan2(dx, dz));
        if (knock > 0)
        {
            Body.V.X -= dx / l * knock;
            Body.V.Z -= dz / l * knock;
            Body.V.Y = Math.Max(Body.V.Y, knock * 0.45);
        }
        if (Hp > 0) return;
        Hp = 0;
        dead = true;
        sound.Play("downed");
    }

    private void Dangers(double dt)
    {
        chipT -= dt;
        if ((shieldT -= dt) < 0) Shield = Math.Max(0, Shield - dt * 12);
        var p = Body.P;
        foreach (var e in Sim.Foes)
        {
            var cy = e.Def.Flying ? e.P.Y : e.P.Y + e.Def.H * 0.5;
            if (e.State is Es.Leap or Es.Roll && e.Bitten <= 0)
            {
                var y = Math.Max(p.Y + 0.2, Math.Min(cy, p.Y + 1.7));
                if (new V3(e.P.X - p.X, cy - y, e.P.Z - p.Z).Len < e.Def.R + 0.75)
                {
                    e.Bitten = 1;
                    Harm(Sim.DmgOut(e), e.P, e.Def.Boss ? 12 : e.State == Es.Roll ? 15 : 3);
                }
            }
            if (e.Type == "crab" && e.State != Es.Roll && p.Y < e.P.Y + e.Def.H * 0.8)
            {
                double dx = p.X - e.P.X, dz = p.Z - e.P.Z, d = Math.Max(Fast(dx, dz), 0.01), gap = e.Def.R + 0.5 - d;
                if (gap > 0)
                {
                    var q = Math.Min(gap, 14 * dt) / d;
                    Body.P.X += dx * q;
                    Body.P.Z += dz * q;
                }
            }
        }
        // Ток между соседними Гроздьями.
        for (var i = 0; i < Sim.Foes.Count; i++)
        {
            var a = Sim.Foes[i];
            if (a.Type != "jelly" || a.State == Es.Spawn) continue;
            for (var j = i + 1; j < Sim.Foes.Count; j++)
            {
                var b = Sim.Foes[j];
                if (b.Type != "jelly" || b.State == Es.Spawn || (a.P - b.P).Len > 11) continue;
                var last = a.P;
                for (var s = 1; s <= 6; s++)
                {
                    var next = a.P + (b.P - a.P) * (s / 6.0);
                    if (s < 6) next += new V3(R.NextDouble() - 0.5, R.NextDouble() - 0.5, R.NextDouble() - 0.5) * 0.5;
                    fx.Line(last, next, 0x8affe6, 0.05, 0.03);
                    last = next;
                }
                var c = new V3(p.X, Math.Max(p.Y + 0.3, Math.Min(p.Y + Body.Eye, (a.P.Y + b.P.Y) / 2)), p.Z);
                var ab = b.P - a.P;
                var t = Clamp01((c - a.P).Dot(ab) / Math.Max(ab.Dot(ab), 1e-6));
                if ((c - (a.P + ab * t)).Len > 0.6 || chipT > 0) continue;
                chipT = 0.45;
                sound.Play("jelly_zap", 0.9);
                Harm(Sim.DmgOut(a) * 0.8, a.P, 0, true);
            }
        }
        for (var i = Sim.Bolts.Count - 1; i >= 0; i--)
        {
            var f = Sim.Bolts[i];
            f.Life -= dt;
            if (f.Home > 0 && f.Life > 3.4)
            {
                var want = (new V3(p.X, p.Y + 1, p.Z) - f.P).Norm() * f.V.Len;
                f.V += (want - f.V) * Math.Min(1, f.Home * dt);
            }
            f.P += f.V * dt;
            var cy = Math.Max(p.Y + 0.3, Math.Min(f.P.Y, p.Y + Body.Eye));
            var gone = f.Life <= 0 || f.P.Y < world.Height(f.P.X, f.P.Z);
            if (new V3(f.P.X - p.X, f.P.Y - cy, f.P.Z - p.Z).Len < f.R + 0.34 && Body.Invuln <= 0) { Harm(f.Dmg, f.P, 2); gone = true; }
            if (!gone)
                foreach (var c in world.Near(f.P.X, f.P.Z))
                    if (!c.Box && f.P.Y > c.Y0 && f.P.Y < c.Y1 && Fast(f.P.X - c.X, f.P.Z - c.Z) < c.R) { gone = true; break; }
            fx.Spot(f.P, f.Color, f.R * 1.7);
            fx.Spot(f.P, f.Color, f.R * 4, Fx.Glow, 0.7);
            if (!gone) continue;
            fx.Burst(f.P, 6, 0xffffff, f.Color, 5, 0.06, 0.3, Fx.Streak);
            Sim.Bolts.RemoveAt(i);
        }
        for (var i = Sim.Teles.Count - 1; i >= 0; i--)
        {
            var t = Sim.Teles[i];
            t.T += dt;
            fx.Tele(t);
            if (t.T < t.Delay) continue;
            Sim.Teles.RemoveAt(i);
            if (t.Dmg <= 0) continue;
            fx.Boom(t.P + new V3(0, 0.4, 0), t.R, t.Color);
            sound.Play("explosion", 0.7, 1.1, 0.1, t.P, 0.05);
            if (Fast(t.P.X - p.X, t.P.Z - p.Z) < t.R + 0.3 && Math.Abs(p.Y - t.P.Y) < 2.4) Harm(t.Dmg, t.P, 9);
        }
    }

    // ------------------------------------------------------------ картинка

    private readonly float[] dropData = new float[40 * 12];
    private void Draw(double dt, double alpha)
    {
        // Камера: толчок выстрела, дрожь, наклон на бегу.
        var sdt = Math.Min(dt, 0.033);
        punchVx += (-190 * punchX - 20 * punchVx) * sdt;
        punchVy += (-190 * punchY - 20 * punchVy) * sdt;
        punchX += punchVx * sdt;
        punchY += punchVy * sdt;
        dip = Damp(dip, 0, 9, dt);
        trauma = Math.Max(0, trauma - dt * 1.7);
        var sh = trauma * trauma;
        double Shake(double f) => (Math.Sin(clock * f) + Math.Sin(clock * f * 1.7 + 2)) * 0.5;
        var right = Body.V.Dot(Body.Right);
        tilt = Damp(tilt, Clamp(-right * 0.0028, -0.04, 0.04) + (Body.Sliding ? 0.055 : 0), 9, dt);
        var fall = dead ? Math.Min(1, deadT * 1.6) : 0;
        Cam.Position = new((float)Body.P.X, (float)(Body.P.Y + Lerp(Body.Eye, 0.35, fall) - dip), (float)Body.P.Z);
        Cam.Rotation = new((float)(Body.Pitch + Body.KickY + punchY * 0.12 + Shake(31) * sh * 0.05), (float)(Body.Yaw + Body.KickX + Math.PI + punchX * 0.12 + Shake(27) * sh * 0.05), (float)(tilt + Shake(23) * sh * 0.05 + fall * 0.6));
        var boost = Clamp((Body.Speed - 9) * 0.55, 0, 13) + (Body.DashT > 0 ? 6 : 0);
        fov = Damp(fov, (prefs.Fov + boost) * (1 - 0.16 * hands.Sight), 9, dt);
        var half = Math.Tan(fov * Math.PI / 360) * 9 / 16;
        Cam.Fov = (float)(Math.Atan(half) * 360 / Math.PI);
        zoom = (float)(half / Math.Tan(29 * Math.PI / 180));

        if (Body.Hooked)
        {
            var a = V3.From(Cam.GlobalTransform * new Vector3(-0.32f, -0.3f, -0.6f));
            var k = Clamp01(Body.HookT / Math.Max(Body.HookFly, 0.01));
            fx.Line(a, a + (Body.HookAt - a) * k, 0x7cf0dc, 0.03, 0.001);
        }
        hands.Frame(dt, new HandState
        {
            Speed = Body.Speed, Dx = swX * 4, Dy = swY * 4, Reload = ReloadK, Vy = Body.V.Y, Grounded = Body.Grounded, Sliding = Body.Sliding,
            Aim = Bot == null ? Playing && (Input.IsMouseButtonPressed(MouseButton.Xbutton1) || Input.IsPhysicalKeyPressed(Godot.Key.Alt)) : Bot.Aim, Visible = !dead,
        }, zoom);
        foes.Frame(Sim.Foes, alpha, dt);
        var n = 0;
        foreach (var d in Sim.Drops)
        {
            if (n >= 40) break;
            var o = n++ * 12;
            float c = (float)Math.Cos(clock * 2 + n) * 0.22f, s = (float)Math.Sin(clock * 2 + n) * 0.22f;
            dropData[o] = c; dropData[o + 2] = s; dropData[o + 3] = (float)d.P.X;
            dropData[o + 5] = 0.22f; dropData[o + 7] = (float)(d.P.Y - 0.2 + Math.Sin(clock * 2.6 + n) * 0.12);
            dropData[o + 8] = -s; dropData[o + 10] = c; dropData[o + 11] = (float)d.P.Z;
            fx.Spot(d.P + new V3(0, 0.2, 0), 0x8ffff0, 0.7, Fx.Glow, 0.5);
        }
        drops.VisibleInstanceCount = n;
        if (n > 0) RenderingServer.MultimeshSetBuffer(drops.GetRid(), dropData);
        fx.Frame(dt);

        for (var i = 0; i < 3; i++) if (Sim.Phase != Phase.Done) Env.SetBeacon(i, Sim.Charge[i]);
        Env.SetGate(Sim.Phase == Phase.Gate ? 1 : Sim.Phase == Phase.Boss ? 0.35 : 0);
        Env.SetTide(Sim.Tide);
        Env.Frame(Cam.Position, Body.P.G, dt);

        hurtFx = Math.Max(0, hurtFx - dt * 1.6);
        flashFx = Math.Max(0, flashFx - dt * 1.5);
        var low = Clamp01(0.32 - Hp / MaxHp) * 1.8 * (0.7 + 0.3 * Math.Sin(clock * 5));
        rush = Damp(rush, Clamp01((new V3(Body.V.X, Body.V.Y * 0.7, Body.V.Z).Len - 12) / 17), 7, dt);
        var g = Env.Grade;
        g.SetShaderParameter(N.Hurt, (float)Math.Max(hurtFx, low));
        g.SetShaderParameter(N.Dead, dead ? (float)Math.Min(1, deadT) : 0f);
        g.SetShaderParameter(N.Flash, (float)(flashFx * flashFx));
        g.SetShaderParameter(N.Speed, (float)rush);

        var heat = 0;
        foreach (var e in Sim.Foes) if ((e.P - Body.P).Len < 34) heat++;
        var hot = Sim.Active >= 0 || heat > 2;
        var boss = Sim.Phase == Phase.Boss;
        if (Playing)
        {
            sound.Loop("music_calm", boss || hot ? 0 : 0.75);
            sound.Loop("music_combat", !boss && hot ? 0.75 : 0);
            sound.Loop("music_boss", boss ? 0.85 : 0);
            sound.Loop("beacon_loop", Sim.Active >= 0 ? 0.35 : 0);
            sound.Loop("amb_tide", Sim.TideOn > 0 ? 0.6 : 0);
        }
        hud.Frame(dt);
    }

    /// Ставит сцену для снимка: место, враги, оружие и нужный миг.
    public async Task Stage(string name, Func<Task> shoot)
    {
        async Task Run(int frames) { for (var i = 0; i < frames; i++) await ToSignal(GetTree(), SceneTree.SignalName.ProcessFrame); }
        Bot = new Bot { Script = new Keys { Pick = -1 } };
        Sim.Foes.Clear();
        Sim.Bolts.Clear();
        Hp = MaxHp;
        // Самые ровные и свободные места у фонарей: чтобы камера не стояла в кустах и камнях.
        double Rough(double x, double z)
        {
            var h = world.GroundAt(x, z, 200, 400);
            var worst = 0.0;
            for (var i = -3; i <= 3; i++) for (var j = -3; j <= 3; j++) worst = Math.Max(worst, Math.Abs(world.GroundAt(x + i * 2 - 3, z + j * 2 - 4, 200, 400) - h));
            return worst + world.Props.Count(p => p.Model != "lamp" && Fast(p.X - x + 2, p.Z - z + 3) < 7) * 0.5;
        }
        var spots = world.Props.Where(p => p.Model == "lamp" && Fast(p.X - world.Spawn.X, p.Z - world.Spawn.Z) > 20).OrderBy(p => Rough(p.X + 5, p.Z + 6)).Take(6).ToArray();
        var lamp = spots[Array.IndexOf(new[] { "revolver", "smg", "shotgun", "match", "reload", "aim" }, name.StartsWith("match") ? "match" : name) is var spot and >= 0 ? spot : 3];
        var arena = name is "boss";
        var at = arena ? world.Arena + new V3(20, 0, 6) : new V3(lamp.X + 5, 0, lamp.Z + 6);
        at.Y = world.GroundAt(at.X, at.Z, 200, 400);
        var to = arena ? world.Arena : new V3(lamp.X - 2, 0, lamp.Z - 3);
        Body.Place(at, Math.Atan2(to.X - at.X, to.Z - at.Z));
        if (name == "tide")
        {
            Sim.Flood();
            // Берег, с которого впереди видно много воды.
            double Wet(double x, double z, double a) { var n = 0; for (var d = 5; d < 45; d += 3) if (world.GroundAt(x + Math.Sin(a) * d, z + Math.Cos(a) * d, 200, 400) is var h && h < world.TideY - 0.4 && h > -50) n++; return n; }
            var best = -1.0;
            foreach (var p in world.Props)
            {
                var h = world.GroundAt(p.X + 4, p.Z + 4, 200, 400);
                if (h < world.TideY + 0.2 || h > world.TideY + 2) continue;
                for (var a = 0.0; a < 6.2; a += 0.4)
                {
                    if (Wet(p.X + 4, p.Z + 4, a) is var w && w <= best) continue;
                    best = w;
                    Body.Place(new(p.X + 4, h, p.Z + 4), a);
                }
            }
            at = Body.P;
        }
        var f = new V3(Math.Sin(Body.Yaw), 0, Math.Cos(Body.Yaw));
        if (arena)
        {
            Sim.Phase = Phase.Gate;
            Sim.CallBoss();
            Sim.Boss!.State = Es.Move;
            Body.Pitch = 0.22;
        }
        else
        {
            var kinds = name switch { { } mm when mm.StartsWith("match") => new[] { "crab" }, "smg" => ["shade", "shade", "moth"], "shotgun" => ["shade", "jelly", "jelly"], "reload" => ["moth"], "tide" => [], _ => ["shade", "crab"] };
            for (var i = 0; i < kinds.Length; i++)
            {
                var d = name.StartsWith("match") ? 3.4 : 6 + i * 1.5;
                var q = at + f * d + Body.Right * ((i - (kinds.Length - 1) / 2.0) * 2.4);
                var e = Sim.Spawn(kinds[i], q.X, q.Z, false);
                e.State = Es.Stun;
                e.T = 99;
                e.Age = 5;
                e.Yaw = e.PrevYaw = Body.Yaw + Math.PI;
                if (e.Def.Flying) e.P.Y = e.Prev.Y = at.Y + 2.2;
            }
        }
        var gun = name switch { "smg" => 1, "shotgun" => 2, { } m when m.StartsWith("match") => 3, _ => 0 };
        Bot.Script = new Keys { Pick = gun };
        await Run(1);
        Bot.Script = new Keys { Pick = -1 };
        // Кадры здесь редкие, поэтому время идёт шагами по 50 мс.
        await Run(14);
        Bot.Aim = name == "aim";
        if (Bot.Aim) await Run(6);
        if (name == "reload") { ammo[0] = 2; Bot.Script = new Keys { Pick = -1, Reload = true }; await Run(11); }
        else if (!arena && name != "tide")
        {
            Bot.Script = new Keys { Pick = -1, Fire = true, FireHit = true };
            await Run(name.StartsWith("match") ? int.Parse("0" + name[5..]) is var n and > 0 ? n : 4 : 1);
        }
        hud.Note("", "", 0);
        await shoot();
        Bot.Aim = false;
    }
}
