using System;
using System.Collections.Generic;
using Godot;
using static Vastro.U;

namespace Vastro;

/// Всё, что нарисовано поверх игры.
public partial class Hud : Control
{
    public Game G = null!;
    private readonly record struct Num(V3 P, string Text, bool Crit, double Born, float Dx);
    private readonly List<Num> nums = [];
    private readonly List<(double Angle, double T)> pains = [];
    private double time, hitT, weakT, killT;
    private string note = "", sub = "";
    private double noteT;
    private static readonly Color Gold = Rgb(0xffc46a), White = new(1, 0.98f, 0.94f), Dim = new(1, 0.98f, 0.94f, 0.62f), Dark = new(0.02f, 0.05f, 0.1f, 0.55f), Mint = Rgb(0x7cf0dc), Pink = Rgb(0xff8ad8);
    public static Font Bold = null!, Plain = null!;

    public static void LoadFonts()
    {
        Font Make(int w)
        {
            var f = (FontFile)GD.Load<FontFile>($"res://assets/fonts/golos-text-cyrillic-{w}-normal.woff2");
            f.Fallbacks = [GD.Load<FontFile>($"res://assets/fonts/golos-text-latin-{w}-normal.woff2")];
            return f;
        }
        Bold = Make(700);
        Plain = Make(500);
    }
    public Hud()
    {
        SetAnchorsPreset(LayoutPreset.FullRect);
        MouseFilter = MouseFilterEnum.Ignore;
    }

    public void Number(Foe e, double dmg, bool crit)
    {
        if (nums.Count > 40) nums.RemoveAt(0);
        nums.Add(new(e.Center + new V3(0, e.Def.H * 0.4, 0), Math.Round(dmg).ToString("0"), crit, time, (float)(Random.Shared.NextDouble() - 0.5) * 50));
    }
    public void Hit(bool weak, bool kill)
    {
        hitT = 0.16;
        if (weak) weakT = 0.2;
        if (kill) killT = 0.3;
    }
    public void Pain(double angle) => pains.Add((angle, 1));
    public void Note(string text, string more = "", double t = 4) { note = text; sub = more; noteT = t; }

    public void Frame(double dt)
    {
        time += dt;
        hitT -= dt;
        weakT -= dt;
        killT -= dt;
        noteT -= dt;
        nums.RemoveAll(n => time - n.Born > 0.75);
        for (var i = pains.Count - 1; i >= 0; i--)
        {
            pains[i] = (pains[i].Angle, pains[i].T - dt * 1.4);
            if (pains[i].T <= 0) pains.RemoveAt(i);
        }
        QueueRedraw();
    }

    private void Text(Font f, Vector2 at, string s, int size, Color c, HorizontalAlignment align = HorizontalAlignment.Left)
    {
        const float w = 900;
        var p = align == HorizontalAlignment.Center ? at - new Vector2(w / 2, 0) : align == HorizontalAlignment.Right ? at - new Vector2(w, 0) : at;
        DrawStringOutline(f, p, s, align, align == HorizontalAlignment.Left ? -1 : w, size, 5, new Color(0.01f, 0.03f, 0.07f, 0.6f * c.A));
        DrawString(f, p, s, align, align == HorizontalAlignment.Left ? -1 : w, size, c);
    }
    private void Bar(Vector2 at, float w, float h, double k, Color c)
    {
        DrawRect(new Rect2(at - Vector2.One * 2, new(w + 4, h + 4)), Dark);
        DrawRect(new Rect2(at, new(w * (float)Clamp01(k), h)), c);
    }
    private void Diamond(Vector2 p, float r, Color fill, Color edge)
    {
        Vector2[] q = [p + new Vector2(0, -r), p + new Vector2(r, 0), p + new Vector2(0, r), p + new Vector2(-r, 0), p + new Vector2(0, -r)];
        if (fill.A > 0) DrawColoredPolygon(q[..4], fill);
        DrawPolyline(q, edge, 2, true);
    }

    public override void _Draw()
    {
        if (G.Sim == null || G.Cam == null) return;
        var (w, h) = (Size.X, Size.Y);
        var mid = new Vector2(w / 2, h / 2);
        var sim = G.Sim;
        var body = G.Body;

        // Прицел показывает настоящий разброс.
        if (G.Sight < 0.6)
        {
            var spread = (float)(6 + G.Spread * h * 0.9);
            var c = hitT > 0 ? Gold : new Color(1, 1, 1, 0.85f);
            if (G.Blade) DrawArc(mid, 15, -0.9f, 0.9f, 14, c, 2, true);
            else foreach (var d in new[] { Vector2.Up, Vector2.Down, Vector2.Left, Vector2.Right }) DrawLine(mid + d * spread, mid + d * (spread + 8), c, 2, true);
            DrawCircle(mid, 1.6f, c);
            if (G.HookReady) { DrawArc(mid, 22, 2.6f, 3.68f, 8, new Color(Mint, 0.7f), 2, true); DrawArc(mid, 22, -0.54f, 0.54f, 8, new Color(Mint, 0.7f), 2, true); }
        }
        else DrawCircle(mid, 2.2f, Rgb(0xff6a4a));
        if (hitT > 0 || killT > 0)
        {
            var c = killT > 0 ? Rgb(0xff6a4a) : weakT > 0 ? Gold : White;
            var r = killT > 0 ? 15f : 10f;
            foreach (var d in new[] { new Vector2(1, 1), new(-1, 1), new(1, -1), new(-1, -1) }) DrawLine(mid + d * r * 0.55f, mid + d * r, c, 2.5f, true);
        }
        foreach (var (angle, t) in pains)
        {
            var a = (float)Wrap(body.Yaw - angle) - Mathf.Pi / 2;
            DrawArc(mid, 130, a - 0.35f, a + 0.35f, 16, new Color(1, 0.3f, 0.3f, (float)t * 0.8f), 7, true);
        }

        foreach (var q in nums)
        {
            var age = (float)(time - q.Born);
            var p = q.P.G + new Vector3(0, age * 1.4f, 0);
            if (G.Cam.IsPositionBehind(p)) continue;
            var c = q.Crit ? Gold : White;
            c.A = 1 - Mathf.Clamp((age - 0.4f) / 0.35f, 0, 1);
            Text(Bold, G.Cam.UnprojectPosition(p) + new Vector2(q.Dx, 0), q.Text, q.Crit ? 27 : 20, c, HorizontalAlignment.Center);
        }

        // Метки маяков, врат и трамвая.
        for (var i = 0; i < 3; i++)
        {
            var b = sim.Beacons[i];
            if (sim.Charge[i] < 1 && sim.Phase == Phase.Beacons) Marker(new(b.X, b.Y + 9, b.Z), sim.Active == i ? Gold : White, sim.Charge[i]);
        }
        if (sim.Phase == Phase.Gate) Marker(sim.W.Arena + new V3(0, 3, 0), Pink, 0);
        if (sim.Phase == Phase.Depart) Marker(sim.W.Spawn + new V3(0, 5, 0), Gold, 0);

        // Здоровье, рывки, патроны.
        Text(Bold, new(28, h - 52), Math.Ceiling(G.Hp).ToString("0"), 34, White);
        if (G.Shield > 0.5) Text(Bold, new(110, h - 54), $"+{G.Shield:0}", 20, Mint);
        Bar(new(28, h - 40), 260, 9, G.Hp / G.MaxHp, G.Hp < G.MaxHp * 0.3 ? Rgb(0xff5a4a) : Gold);
        if (G.Shield > 0.5) Bar(new(28, h - 46), 260, 3, G.Shield / 60, Mint);
        for (var i = 0; i < 2; i++) Diamond(new(262 + i * 20, h - 60), 7, i < body.Dashes ? Gold : new Color(0, 0, 0, 0), Gold);
        var gun = G.Gun;
        if (!G.Blade)
        {
            Text(Bold, new(w - 78, h - 34), G.Ammo.ToString(), 46, G.Ammo <= gun.Mag * 0.25 ? Rgb(0xff8a5a) : White, HorizontalAlignment.Right);
            Text(Plain, new(w - 28, h - 34), $"/{gun.Mag}", 20, Dim, HorizontalAlignment.Right);
        }
        Text(Bold, new(w - 28, h - 86), gun.Name, 20, Rgb(gun.Color), HorizontalAlignment.Right);
        for (var i = 0; i < Game.Rack.Length; i++) Text(Plain, new(w - 28, h - 112 - 20 * (Game.Rack.Length - 1 - i)), $"{i + 1}  {Db.Game.Weapons[Game.Rack[i]].Name}", 14, i == G.Cur ? White : new Color(1, 1, 1, 0.38f), HorizontalAlignment.Right);
        var hook = Clamp01(1 - body.HookCd / 3.6);
        Text(Plain, new(28, h - 86), "Гарпун  ПКМ", 14, hook >= 1 ? Mint : Dim);
        Bar(new(28, h - 80), 86, 3, hook, Mint);

        // Задача.
        for (var i = 0; i < 3; i++)
        {
            var p = new Vector2(w / 2 - 50 + i * 50, 34);
            if (i < 2) DrawLine(p + new Vector2(12, 0), p + new Vector2(38, 0), new Color(Gold, 0.5f), 2);
            Diamond(p, 9, sim.Charge[i] >= 1 ? Gold : new Color(0, 0, 0, 0.3f), Gold);
        }
        var task = sim.Phase switch
        {
            Phase.Beacons when sim.Active >= 0 => $"Держитесь в свете маяка: {sim.Charge[sim.Active] * 100:0}%",
            Phase.Beacons => "Разожгите три маяка",
            Phase.Gate => "Врата открыты. Войдите в круг",
            Phase.Boss => "Погасите Мать Моли",
            _ => "Возвращайтесь к трамваю",
        };
        Text(Plain, new(w / 2, 70), task, 17, White, HorizontalAlignment.Center);
        Text(Bold, new(28, 40), $"ур. {sim.Level}", 16, White);
        Bar(new(84, 31), 130, 6, sim.Xp / Sim.Need(sim.Level), Rgb(0x8fb8ff));
        Text(Plain, new(w - 28, 40), $"{(int)sim.Age / 60}:{(int)sim.Age % 60:00}", 17, White, HorizontalAlignment.Right);
        if (G.ShowFps) Text(Plain, new(w - 28, 64), G.PaceText, 13, Dim, HorizontalAlignment.Right);
        if (sim.TideOn == 1) Text(Bold, new(w / 2, 100), "Прилив близко", 20, Mint, HorizontalAlignment.Center);
        if (sim.Boss is { } boss)
        {
            Text(Bold, new(w / 2, h - 72), "Мать Моли", 20, Pink, HorizontalAlignment.Center);
            Bar(new(w / 2 - 260, h - 60), 520, 10, boss.Hp / boss.MaxHp, Pink);
        }
        if (G.UseText != "")
        {
            Text(Bold, mid + new Vector2(0, 92), G.UseText, 19, White, HorizontalAlignment.Center);
        }
        if (G.ReloadK > 0) Bar(mid + new Vector2(-40, 40), 80, 3, G.ReloadK, White);
        if (noteT > 0)
        {
            var a = (float)Math.Min(1, noteT);
            Text(Bold, new(w / 2, h * 0.27f), note, 38, new Color(Gold, a), HorizontalAlignment.Center);
            if (sub != "") Text(Plain, new(w / 2, h * 0.27f + 34), sub, 18, new Color(White, a), HorizontalAlignment.Center);
        }
    }

    private void Marker(V3 at, Color c, double k)
    {
        var cam = G.Cam;
        var p = at.G;
        var dist = Fast(at.X - G.Body.P.X, at.Z - G.Body.P.Z);
        var behind = cam.IsPositionBehind(p);
        var s = cam.UnprojectPosition(p);
        if (behind) s = new(Size.X - s.X, Size.Y - 90);
        s = new(Math.Clamp(s.X, 46, Size.X - 46), Math.Clamp(s.Y, 110, Size.Y - 150));
        var near = (float)Clamp((dist - 8) / 14, 0.25, 1);
        Diamond(s, 11, new Color(0.02f, 0.05f, 0.1f, 0.6f * near), new Color(c, near));
        if (k > 0) DrawArc(s, 17, -Mathf.Pi / 2, -Mathf.Pi / 2 + Mathf.Tau * (float)k, 24, new Color(Gold, near), 3, true);
        Text(Bold, s + new Vector2(0, 32), $"{dist:0} м", 14, new Color(White, near), HorizontalAlignment.Center);
    }
}
