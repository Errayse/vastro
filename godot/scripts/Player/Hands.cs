using System;
using System.Collections.Generic;
using System.Linq;
using Godot;
using static Vastro.U;

namespace Vastro;

/// Место клинка: где кисть, куда смотрит остриё (влево, вверх) и поворот вокруг своей оси.
public readonly record struct Key(double X, double Y, double Z, double Yaw, double Pitch, double Roll)
{
    public static Key Mix(Key a, Key b, double k) => new(Lerp(a.X, b.X, k), Lerp(a.Y, b.Y, k), Lerp(a.Z, b.Z, k), Lerp(a.Yaw, b.Yaw, k), Lerp(a.Pitch, b.Pitch, k), Lerp(a.Roll, b.Roll, k));
}

public struct HandState
{
    public double Speed, Dx, Dy, Reload, Vy, Guard;
    public bool Grounded, Sliding, Aim, Visible;
}

/// Оружие в руках: качание, отдача, прицел, перезарядка, удары. Перенос viewmodel.ts и holds.ts.
public partial class Hands : Node3D
{
    private sealed record Hold(Vector2 At, double Lean, Vector2? Left, bool Cup, Vector3 Rest, float Scale, double Weight);
    // Vector2 здесь (z, y): место на оружии в его метрах.
    private static readonly Dictionary<string, Hold> Holds = new()
    {
        ["revolver"] = new(new(0.149f, -0.016f), 0.46, new(0.149f, -0.03f), true, new(0.135f, -0.165f, -0.45f), 0.98f, 0.7),
        ["smg"] = new(new(0.134f, -0.057f), 0.4, new(-0.165f, 0.004f), false, new(0.165f, -0.2f, -0.4f), 0.9f, 0.8),
        ["shotgun"] = new(new(0.28f, -0.022f), 0.6, new(-0.15f, -0.037f), false, new(0.165f, -0.19f, -0.35f), 0.88f, 1.15),
        ["match"] = new(new(0.343f, -0.002f), 0.95, null, false, new(0.2f, -0.17f, -0.44f), 0.82f, 0.8),
    };
    private static readonly Key RestKey = new(0.21, -0.17, -0.45, 0.42, 0.8, -0.35);
    private static readonly Key[][] Chain =
    [
        [new(0.31, -0.03, -0.4, -1.05, 0.5, -1.2), new(0.09, -0.1, -0.52, 0.1, 0.72, -1.4), new(-0.24, -0.17, -0.44, 1.35, -0.2, -1.65)],
        [new(-0.22, -0.05, -0.4, 1.3, 0.4, 1.2), new(0.05, -0.1, -0.52, 0.05, 0.66, 1.4), new(0.33, -0.17, -0.42, -1.2, -0.2, 1.65)],
        [new(0.2, 0.09, -0.36, 0.15, 2, -0.15), new(0.1, 0, -0.54, 0.15, 0.95, -0.1), new(-0.02, -0.25, -0.5, 0.3, -0.75, 0)],
    ];
    private const double Wind = 0.1, Mid = 0.27, End = 0.46, Stay = 1.15;

    private sealed class Held { public Node3D Root = null!; public Vector3 Muzzle, Mag, Left; public double EyeZ, EyeY; }
    private readonly Dictionary<string, Held> guns = [];
    private readonly Arm right, left;
    private readonly List<ShaderMaterial> mats = [];
    private readonly MeshInstance3D flash, shell, trail;
    private readonly ShaderMaterial flashMat, trailMat;
    private readonly OmniLight3D light;
    private string cur = "revolver";
    private readonly Spring back = new(260, 24), rise = new(210, 19), aside = new(190, 17), roll = new(170, 15), sink = new(150, 17);
    private double swayX, swayY, swapT = 1, bob, breath, flashT, throwT = 1, lift, stop;
    private bool grounded = true;
    private float shownZoom = -1;
    public double Sight { get; private set; }
    private Key[]? blow;
    private Key from, pose = RestKey;
    private double blowT, blowDur;
    private (double From, double To)? steps;
    private static readonly Random R = Random.Shared;

    private static readonly Quaternion UnderQ = new Basis(new Vector3(0.1f, 0.995f, 0).Normalized(), new Vector3(-0.776f, 0.078f, -0.626f).Normalized(), new Vector3(-0.622f, 0.063f, 0.78f).Normalized()).Orthonormalized().GetRotationQuaternion();

    public Hands(Biome b)
    {
        ShaderMaterial Style(string stuff, double glow, float rim, float size)
        {
            var m = Assets.Styled("hands", stuff, b, (float)glow, rim, size, false);
            mats.Add(m);
            return m;
        }
        var arms = Style("w_revolver", 0, 0.28f, 0.16f);
        arms.SetShaderParameter("painted", 1f);
        arms.SetShaderParameter("relief", 0f);
        arms.SetShaderParameter("grain", 0.35f);
        AddChild(right = new Arm(false, arms));
        AddChild(left = new Arm(true, arms));
        foreach (var (id, h) in Holds)
        {
            var def = Db.Game.Weapons[id];
            var (mesh, _) = Assets.Model(def.Model);
            Vector3 From(double z, double y) => new Vector3(0, (float)(y - h.At.Y), (float)(z - h.At.X)) * h.Scale;
            var root = new Node3D { Visible = false };
            root.AddChild(new MeshInstance3D { Mesh = mesh, MaterialOverride = Style(def.Model, 1.3, 0.22f, 0.12f), Scale = Vector3.One * h.Scale, Position = From(0, 0), CastShadow = GeometryInstance3D.ShadowCastingSetting.Off, Layers = 2, ExtraCullMargin = 50 });
            AddChild(root);
            var box = mesh.GetAabb();
            var pts = ((ArrayMesh)mesh).SurfaceGetArrays(0)[(int)Mesh.ArrayType.Vertex].AsVector3Array();
            var len = def.Length;
            var bore = pts.Where(p => p.Z <= box.Position.Z + len * 0.06).Average(p => p.Y);
            var crest = pts.Where(p => p.Z >= -len && p.Z <= len * 0.3 && Math.Abs(p.X) < 0.03).Max(p => p.Y);
            guns[id] = new Held
            {
                Root = root, Muzzle = From(box.Position.Z, bore), Mag = From(-len * 0.12, box.Position.Y * 0.7), Left = h.Left is { } l ? From(l.X, l.Y) : Vector3.Zero,
                EyeZ = len * 0.1, EyeY = crest + 0.014,
            };
        }
        flashMat = new ShaderMaterial { Shader = Assets.Shade("muzzle") };
        flashMat.SetShaderParameter("mist", Assets.Mist);
        flash = new MeshInstance3D { Mesh = FlashMesh(), MaterialOverride = flashMat, Layers = 2, ExtraCullMargin = 50, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off };
        AddChild(flash);
        trailMat = new ShaderMaterial { Shader = Assets.Shade("trail") };
        trail = new MeshInstance3D { Mesh = ribbon, MaterialOverride = trailMat, Layers = 2, ExtraCullMargin = 50, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off };
        AddChild(trail);
        mats.Add(flashMat);
        mats.Add(trailMat);
        var brass = Style("w_revolver", 0, 0.3f, 0.1f);
        brass.SetShaderParameter("painted", 1f);
        var cap = new CapsuleMesh { Radius = 0.017f, Height = 0.074f, RadialSegments = 14, Rings = 5 };
        var arr = cap.GetMeshArrays();
        shell = new MeshInstance3D { Mesh = Flora.Build([.. arr[0].AsVector3Array()], [.. arr[1].AsVector3Array()], [.. Enumerable.Repeat(Lin(0xe09a48), arr[0].AsVector3Array().Length)], null, arr[(int)Mesh.ArrayType.Index].AsInt32Array()), MaterialOverride = brass, Visible = false, Layers = 2, ExtraCullMargin = 50, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off };
        AddChild(shell);
        light = new OmniLight3D { OmniRange = 9, LightEnergy = 0, LightVolumetricFogEnergy = 1.5f };
        AddChild(light);
        // Свой мягкий свет, чтобы оружие читалось и в тени.
        AddChild(new OmniLight3D { Position = new(-0.5f, 0.75f, 0.5f), LightColor = Rgb(0xfff0d8), LightEnergy = 1.1f, OmniRange = 3, LightCullMask = 2, LightVolumetricFogEnergy = 0, LightSpecular = 0.6f });
        Show(cur);
    }

    private static ArrayMesh FlashMesh()
    {
        List<Vector3> p = [];
        List<Vector2> uv = [], side = [];
        void Quad(Func<double, double, Vector3> at, float tongue)
        {
            foreach (var (u, v) in new[] { (0.0, 0.0), (1, 0), (1, 1), (0, 0), (1, 1), (0, 1) })
            {
                p.Add(at(u, v));
                uv.Add(new((float)u, (float)v));
                side.Add(new(tongue, 0));
            }
        }
        Quad((u, v) => new((float)(u - 0.5) * 0.44f, (float)(v - 0.5) * 0.44f, 0), 0);
        Quad((u, v) => new(0, (float)(v - 0.5) * 0.2f, (float)(0.04 - u * 0.46)), 1);
        Quad((u, v) => new((float)(v - 0.5) * 0.2f, 0, (float)(0.04 - u * 0.46)), 1);
        var a = new Godot.Collections.Array();
        a.Resize((int)Mesh.ArrayType.Max);
        a[(int)Mesh.ArrayType.Vertex] = p.ToArray();
        a[(int)Mesh.ArrayType.TexUV] = uv.ToArray();
        a[(int)Mesh.ArrayType.TexUV2] = side.ToArray();
        var m = new ArrayMesh();
        m.AddSurfaceFromArrays(Mesh.PrimitiveType.Triangles, a);
        return m;
    }

    private void Show(string id) { foreach (var (k, h) in guns) h.Root.Visible = k == id; }
    public void Take(string id)
    {
        if (id == cur) return;
        cur = id;
        swapT = 0;
        blow = null;
        Sight = 0;
        pose = RestKey;
        Show(id);
    }

    public void Shot(double kick, int color)
    {
        var w = Holds[cur].Weight;
        // Через прицел толчок принимает плечо: оружие отходит назад, а не прыгает.
        double free = Lerp(1, 0.42, Sight), k = Math.Pow(kick, 0.75);
        back.V += 4.2 * k * Lerp(1, 0.7, Sight) / Math.Pow(w, 0.4);
        rise.V += 7.2 * k * free / Math.Pow(w, 0.6);
        aside.V += (R.NextDouble() - 0.42) * 3.4 * k * free / Math.Pow(w, 0.5);
        roll.V += (R.NextDouble() - 0.5) * 5 * k * free;
        back.K = 300 / w;
        rise.K = 230 / w;
        flashT = 1;
        flashMat.SetShaderParameter("color", Lin(color));
        flashMat.SetShaderParameter("seed", (float)(R.NextDouble() * 6));
        light.LightColor = Rgb(color);
    }
    public void Swing(int step, double dur)
    {
        var i = step % 3;
        blow = Chain[i];
        from = pose;
        blowT = 0;
        blowDur = Math.Max(0.12, dur);
        trailMat.SetShaderParameter("color", Lin(Db.Game.Weapons[cur].Color));
        trailMat.SetShaderParameter("power", i == 2 ? 1.6f : 1f);
        count = 0;
    }
    /// Клинок встретил что-то: замирает на миг, от камня отлетает.
    public void Struck(double power, bool hard)
    {
        stop = Math.Max(stop, 0.035 + 0.045 * power);
        sink.V -= 0.5 * power;
        roll.V += (R.NextDouble() - 0.5) * 6 * power;
        if (!hard) return;
        back.V += 3.2 * power;
        rise.V += 5 * power;
    }
    public void Flinch(double power)
    {
        sink.V -= 1.1 * power;
        rise.V += 2.4 * power;
        roll.V += (R.NextDouble() < 0.5 ? -1 : 1) * 4 * power;
    }
    public void Toss() => throwT = 0;

    /// Дуло в пространстве камеры.
    public Vector3 Muzzle
    {
        get
        {
            var h = guns[cur];
            return h.Root.Position + h.Root.Quaternion * h.Muzzle;
        }
    }

    private static Key BlowAt(Key from, Key[] b, double t)
    {
        if (t < Wind) return Key.Mix(from, b[0], 1 - Math.Pow(1 - t / Wind, 2));
        if (t < Mid) return Key.Mix(b[0], b[1], Math.Pow((t - Wind) / (Mid - Wind), 1.6));
        if (t < End) return Key.Mix(b[1], b[2], 1 - Math.Pow(1 - (t - Mid) / (End - Mid), 1.8));
        return Key.Mix(b[1], b[2], 1 + 0.06 * (1 - Math.Exp(-(t - End) * 6)));
    }
    private static Quaternion Euler(double x, double y, double z) => Quaternion.FromEuler(new((float)x, (float)y, (float)z));
    private static Vector3 At(double x, double y, double z) => new((float)x, (float)y, (float)z);

    public void Frame(double dt, in HandState o, float zoom)
    {
        Visible = o.Visible;
        if (Math.Abs(zoom - shownZoom) > 1e-4f)
        {
            shownZoom = zoom;
            foreach (var m in mats) m.SetShaderParameter(N.Zoom, zoom);
        }
        var h = guns[cur];
        var w = Holds[cur];
        var blade = cur == "match";
        swayX = Damp(swayX, Clamp(-o.Dx * 0.0011, -0.05, 0.05), 10, dt);
        swayY = Damp(swayY, Clamp(o.Dy * 0.0011, -0.05, 0.05), 10, dt);
        lift = Damp(lift, Clamp(-o.Vy * 0.004, -0.05, 0.07), 9, dt);
        if (o.Grounded && !grounded) sink.V -= 0.55;
        grounded = o.Grounded;
        swapT = Math.Min(1, swapT + dt / 0.3);
        throwT = Math.Min(1, throwT + dt / 0.42);
        breath += dt;
        var walks = o.Grounded && !o.Sliding;
        if (walks) bob += o.Speed * dt * 1.08;
        var busy = o.Reload > 0 || swapT < 0.8 || blade;
        Sight = Clamp01(Damp(Sight, o.Aim && !busy ? 1.02 : -0.02, 17, dt));
        double hip = 1 - Sight, still = Lerp(0.12, 1, hip), amp = (walks ? Math.Min(o.Speed / 9, 1.2) : 0.15) * still;
        double sx = swayX * Lerp(0.35, 1, hip), sy = swayY * Lerp(0.35, 1, hip);
        double bx = Math.Sin(bob) * 0.013 * amp, by = -Math.Abs(Math.Cos(bob)) * 0.012 * amp + Math.Sin(breath * 1.7) * 0.0022 * still;
        var sw = 1 - Math.Pow(1 - swapT, 3);
        double kb = back.Update(dt), kr = rise.Update(dt), ka = aside.Update(dt), ko = roll.Update(dt), ks = sink.Update(dt);

        Vector3 p;
        Quaternion q;
        if (blade)
        {
            Fence(dt, o.Guard);
            p = At(pose.X, pose.Y, pose.Z);
            q = Euler(pose.Pitch, pose.Yaw, pose.Roll);
        }
        else
        {
            var (tilt, bump) = Reloading(o.Reload);
            p = w.Rest;
            double ex = tilt * 0.42, ey = 0.03 + tilt * 0.3, ez = tilt * 0.55;
            if (Sight > 0)
            {
                var eye = At(0, h.EyeY - w.At.Y, h.EyeZ - w.At.X) * w.Scale;
                var k = Smooth(0, 1, Sight);
                p = p.Lerp(At(-eye.X, -eye.Y, -0.36 - eye.Z), (float)k);
                ey *= 1 - k;
            }
            p.Y -= (float)(tilt * 0.03);
            p.Z += (float)(bump * 0.02);
            q = Euler(ex + bump * 0.05, ey, ez);
        }
        p += At(bx + sx + ka * 0.012, by + sy + lift * still - (1 - sw) * 0.36 + ks * 0.5, kb * 0.42);
        q = Euler(kr * 0.62 - (1 - sw) * 0.95 + sy * 1.4 * still, sx * 2 * still + ka * 0.32, ko * 0.3 + (o.Sliding ? 0.3 * hip : 0) + sx * 1.6 * still) * q;
        h.Root.Position = p;
        h.Root.Quaternion = q.Normalized();
        Pose(dt, h, w, p, q, o, blade);

        flash.Position = Muzzle;
        flash.Quaternion = h.Root.Quaternion;
        flashT = Math.Max(0, flashT - dt * 17);
        flash.Visible = flashT > 0;
        flashMat.SetShaderParameter(N.On, (float)flashT);
        flash.Scale = Vector3.One * (float)((0.7 + flashT * 0.6) * Lerp(1, 0.55, Sight));
        light.Position = flash.Position + new Vector3(0, 0, -0.3f);
        light.LightEnergy = (float)flashT * 4;
        if (blade) Streak(w);
        Ribbon(dt);
    }

    private void Fence(double dt, double guard)
    {
        if (stop > 0) stop -= dt;
        else if (blow != null)
        {
            var was = blowT;
            blowT += dt / blowDur;
            if (was < End + 0.05 && blowT > Wind * 0.6) steps = (Math.Max(was, Wind * 0.6), Math.Min(blowT, End + 0.05));
        }
        pose = blow != null && blowT < Stay ? BlowAt(from, blow, blowT) : Key.Mix(pose, RestKey, 1 - Math.Exp(-9 * dt));
        if (blow != null && blowT > Stay + 1.5) blow = null;
    }

    private static (double Tilt, double Bump) Reloading(double r)
    {
        if (r <= 0) return (0, 0);
        double Knock(double at) => Math.Max(0, 1 - Math.Abs(r - at) / 0.05);
        return (Smooth(0, 0.18, r) * (1 - Smooth(0.84, 1, r)), Knock(0.24) * -0.8 + Knock(0.79) * 1.6);
    }

    /// Ставит обе руки туда, где их ждут оружие и миг.
    private void Pose(double dt, Held h, Hold w, Vector3 p, Quaternion q, in HandState o, bool blade)
    {
        var quick = 1 - Math.Exp(-22 * dt);
        var lean = new Quaternion(Vector3.Right, (float)-w.Lean);
        right.Reach(p, q * lean, new(0.23f, -0.36f, 0.1f), false);
        right.Close(blade ? Grip.Fist : Grip.Trigger, quick);
        var grip = Grip.Loose;
        var flat = false;
        Vector3 lp;
        Quaternion lq;
        if (w.Left != null)
        {
            lp = p + q * h.Left;
            if (w.Cup)
            {
                lq = q * lean;
                lp += q * new Vector3(-0.012f, -0.012f, -0.022f);
                grip = Grip.Cup;
            }
            else
            {
                lq = q * UnderQ;
                grip = Grip.Under;
                flat = true;
            }
        }
        else
        {
            // Свободная рука держит равновесие.
            var s = blow != null ? Math.Sin(Clamp01(blowT) * Math.PI) : 0;
            lp = At(-0.2 - 0.03 * s, -0.22 - 0.03 * s + Math.Sin(breath * 1.7) * 0.003 + lift + Math.Sin(bob) * 0.008 - (1 - Math.Min(1, swapT * 1.4)) * 0.3, -0.4 + 0.07 * s);
            lq = Euler(0.35, -0.35, 0.3);
        }
        var fresh = false;
        if (o.Reload > 0 && !blade)
        {
            var r = o.Reload;
            // К магазину, вниз с ним, обратно с полным и на место.
            var to = p + q * h.Mag;
            double go = Smooth(0.04, 0.2, r) * (1 - Smooth(0.86, 0.99, r)), down = Smooth(0.24, 0.42, r) * (1 - Smooth(0.55, 0.77, r));
            to += At(-0.07 * down, -0.34 * down, 0.12 * down);
            lp = lp.Lerp(to, (float)go);
            lq = lq.Normalized().Slerp(Euler(0.5, -0.55, 0.75), (float)go);
            if (go > 0.5) { grip = Grip.Pinch; flat = false; }
            fresh = r is > 0.45 and < 0.82;
        }
        if (throwT < 1)
        {
            var k = Math.Max(0, Math.Sin(Math.Min(1, throwT * 1.25) * Math.PI) * 0.999);
            lp = lp.Lerp(At(-0.17, -0.09 + 0.05 * k, Lerp(-0.3, -0.62, Smooth(0.05, 0.35, throwT))), (float)Math.Pow(k, 0.7));
            lq = lq.Normalized().Slerp(Euler(0.25, -0.05, 0.5), (float)k);
            if (throwT < 0.75) grip = Grip.Open;
            flat = false;
        }
        left.Reach(lp, lq, new(-0.23f, -0.36f, 0.1f), flat);
        left.Close(grip, quick);
        shell.Visible = fresh;
        if (fresh)
        {
            shell.Position = left.PalmAt + new Vector3(0, 0.025f, 0);
            shell.Rotation = new(0.3f, 0, 0.35f);
        }
    }

    // ---- след клинка

    private const int Most = 40;
    private readonly Vector3[] roots = new Vector3[Most], tips = new Vector3[Most];
    private readonly double[] age = new double[Most];
    private int count;
    private readonly ImmediateMesh ribbon = new();

    private void Streak(Hold w)
    {
        if (steps is not { } s || blow == null || s.To <= s.From) { steps = null; return; }
        steps = null;
        var tip = (float)((-Db.Game.Weapons[cur].Length * 0.5 - w.At.X) * w.Scale);
        var n = Math.Min(14, (int)Math.Ceiling((s.To - s.From) / 0.03));
        for (var i = 1; i <= n; i++)
        {
            var k = BlowAt(from, blow, Lerp(s.From, s.To, i / (double)n));
            var q = Euler(k.Pitch, k.Yaw, k.Roll);
            var c = At(k.X, k.Y, k.Z);
            Array.Copy(roots, 0, roots, 1, Most - 1);
            Array.Copy(tips, 0, tips, 1, Most - 1);
            Array.Copy(age, 0, age, 1, Most - 1);
            roots[0] = c + q * new Vector3(0, 0, tip * 0.3f);
            tips[0] = c + q * new Vector3(0, 0, tip);
            age[0] = 0;
            count = Math.Min(Most, count + 1);
        }
    }
    private void Ribbon(double dt)
    {
        ribbon.ClearSurfaces();
        var live = 0;
        for (var i = 0; i < count; i++) if ((age[i] += dt / 0.13) < 1) live++;
        if (live < 2) return;
        ribbon.SurfaceBegin(Mesh.PrimitiveType.TriangleStrip);
        for (var i = 0; i < count; i++)
        {
            ribbon.SurfaceSetUV(new((float)age[i], 0));
            ribbon.SurfaceAddVertex(roots[i]);
            ribbon.SurfaceSetUV(new((float)age[i], 1));
            ribbon.SurfaceAddVertex(tips[i]);
        }
        ribbon.SurfaceEnd();
    }
}
