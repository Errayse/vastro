using System;
using System.Collections.Generic;
using Godot;
using static Vastro.U;

namespace Vastro;

/// Искры, дым, лучи, следы и круги опасности. Вся память занята заранее: в бою ничего не создаётся.
public partial class Fx : Node3D
{
    public const int Glow = 0, Streak = 1, Puff = 2, Beam = 3, Ring = 4, Orb = 5;
    private const int Most = 1800, Wide = 20;
    private struct Bit { public Vector3 P, V, Along; public Color C; public float Life, Max, Size, Grow, Drag, Fall, Add, Turn, Spin; public int Shape; public bool Fixed; }
    private readonly Bit[] bits = new Bit[Most];
    private int n;
    private readonly float[] data = new float[Most * Wide];
    private readonly MultiMesh mm;
    private readonly Random r = new();
    private readonly OmniLight3D[] lights = new OmniLight3D[6];
    private readonly (double T, double Max, float Power)[] glow = new (double, double, float)[6];
    private int nextLight;
    private readonly Decal[] marks = new Decal[40];
    private readonly double[] markAge = new double[40];
    private int nextMark;
    private readonly (Decal Rim, Decal Fill)[] rings = new (Decal, Decal)[24];
    private int usedRings;

    public Fx()
    {
        mm = new MultiMesh { TransformFormat = MultiMesh.TransformFormatEnum.Transform3D, UseColors = true, UseCustomData = true, Mesh = new QuadMesh(), InstanceCount = Most, VisibleInstanceCount = 0 };
        mm.CustomAabb = new Aabb(Vector3.One * -2000, Vector3.One * 4000);
        var mat = new ShaderMaterial { Shader = Assets.Shade("spark") };
        mat.SetShaderParameter("mist", Assets.Mist);
        AddChild(new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = mat, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off });
        for (var i = 0; i < lights.Length; i++) AddChild(lights[i] = new OmniLight3D { OmniRange = 9, Visible = false, LightVolumetricFogEnergy = 0.4f });
        GradientTexture2D Spot(float[] at, float[] a) { var c = new Color[a.Length]; for (var i = 0; i < a.Length; i++) c[i] = new(1, 1, 1, a[i]); return new() { Width = 256, Height = 256, Fill = GradientTexture2D.FillEnum.Radial, FillFrom = new(0.5f, 0.5f), FillTo = new(1, 0.5f), Gradient = new Gradient { Offsets = at, Colors = c } }; }
        var scorch = Spot([0, 0.35f, 1], [0.85f, 0.5f, 0]);
        var rim = Spot([0, 0.84f, 0.9f, 0.95f, 0.99f], [0.1f, 0.16f, 1, 1, 0]);
        var fill = Spot([0, 0.93f, 1], [0.5f, 0.35f, 0]);
        for (var i = 0; i < marks.Length; i++) AddChild(marks[i] = new Decal { TextureAlbedo = scorch, Size = new(0.3f, 0.5f, 0.3f), Modulate = new(0.02f, 0.02f, 0.03f, 0.8f), Visible = false, DistanceFadeEnabled = true, DistanceFadeBegin = 30 });
        for (var i = 0; i < rings.Length; i++)
        {
            rings[i] = (new Decal { TextureAlbedo = rim, TextureEmission = rim, Visible = false }, new Decal { TextureAlbedo = fill, TextureEmission = fill, Visible = false });
            AddChild(rings[i].Rim);
            AddChild(rings[i].Fill);
        }
    }

    private void Add(in Bit b) { if (n < Most) bits[n++] = b; else bits[r.Next(Most)] = b; }
    private float Rand(double a, double b) => (float)(a + (b - a) * r.NextDouble());
    private Vector3 Ball() => new Vector3(Rand(-1, 1), Rand(-1, 1), Rand(-1, 1)).Normalized();

    public void Burst(V3 p, int count, int c1, int c2, double speed, double size, double life, int shape, double add = 1, V3 dir = default, double fall = 0, double drag = 1.5, double grow = 0, double bright = 2.2)
    {
        Color a = Lin(c1), b = Lin(c2);
        for (var i = 0; i < count; i++)
        {
            var v = Ball() * Rand(speed * 0.3, speed) + dir.G;
            var l = Rand(life * 0.6, life);
            Add(new Bit
            {
                P = p.G, V = v, C = a.Lerp(b, Rand(0, 1)) * (add > 0.5 ? (float)bright : 1), Life = l, Max = l, Size = Rand(size * 0.6, size), Grow = (float)grow, Drag = (float)drag, Fall = (float)fall, Add = (float)add,
                Shape = shape, Turn = Rand(0, 6.28), Spin = Rand(-1, 1),
            });
        }
    }
    public void Line(V3 a, V3 b, int color, double width, double life, double bright = 3)
    {
        var d = (b - a).G * 0.5f;
        Add(new Bit { P = a.G + d, Along = d, C = Lin(color) * (float)bright, Life = (float)life, Max = (float)life, Size = (float)width, Add = 1, Shape = Beam, Fixed = true });
    }
    /// Пятно на один кадр: снаряды, огоньки.
    public void Spot(V3 p, int color, double size, int shape = Orb, double bright = 2.5) =>
        Add(new Bit { P = p.G, C = Lin(color) * (float)bright, Life = 1e-4f, Max = 0, Size = (float)size, Add = 1, Shape = shape, Fixed = true });

    public void Light(V3 p, int color, double power, double life, double range = 9)
    {
        var i = nextLight++ % lights.Length;
        lights[i].Position = p.G;
        lights[i].LightColor = Rgb(color);
        lights[i].OmniRange = (float)range;
        lights[i].Visible = true;
        glow[i] = (life, life, (float)power);
    }
    public void Mark(V3 p, Vector3 normal, double size)
    {
        var i = nextMark++ % marks.Length;
        var y = normal.Normalized();
        var x = Math.Abs(y.Y) > 0.95f ? Vector3.Right : Vector3.Up.Cross(y).Normalized();
        x = (x - y * x.Dot(y)).Normalized().Rotated(y, Rand(0, 6));
        marks[i].Transform = new Transform3D(new Basis(x, y, x.Cross(y)), p.G);
        marks[i].Size = new((float)size, 0.6f, (float)size);
        marks[i].Visible = true;
        markAge[i] = 14;
    }
    public void Impact(V3 p, Vector3 normal, int color, bool flesh)
    {
        var o = V3.From(normal) * 3.5;
        Burst(p, flesh ? 6 : 5, 0xffffff, color, 6, 0.045, 0.28, Streak, 1, o, 12);
        if (!flesh) Burst(p, 2, 0xb0a8a0, 0x807880, 0.8, 0.22, 0.6, Puff, 0, V3.From(normal), 0, 2, 0.8);
        Burst(p, 1, color, color, 0, flesh ? 0.3 : 0.2, 0.09, Glow);
    }
    public void Boom(V3 p, double radius, int color)
    {
        Burst(p, 26, 0xffffff, color, radius * 5, 0.09, 0.45, Streak, 1, default, 9);
        Burst(p, 10, color, 0x40303a, radius * 1.3, radius * 0.2, 0.8, Puff, 0.25, new V3(0, 1, 0), -1, 2, 0.9);
        Burst(p, 1, 0xfff0d0, color, 0, radius * 0.55, 0.12, Glow, 1, bright: 1.8);
        Wave(p, radius, color);
        Light(p, color, 4, 0.3, radius * 4);
        Mark(p - new V3(0, 0.3, 0), Vector3.Up, radius * 0.9);
    }
    public void Wave(V3 p, double radius, int color) => Add(new Bit { P = p.G, C = Lin(color) * 1.6f, Life = 0.32f, Max = 0.32f, Size = 0.3f, Grow = (float)(radius * 3), Add = 1, Shape = Ring });

    public void Tele(Tele t)
    {
        if (usedRings >= rings.Length) return;
        var (rim, fill) = rings[usedRings++];
        var c = Rgb(t.Color);
        var k = (float)Clamp01(t.T / t.Delay);
        float s = (float)t.R * 2, h = t.Big ? 6 : 4;
        rim.Position = fill.Position = t.P.G;
        rim.Size = new(s, h, s);
        fill.Size = new(Math.Max(s * k, 0.05f), h, Math.Max(s * k, 0.05f));
        rim.Modulate = fill.Modulate = c;
        rim.EmissionEnergy = 2;
        fill.EmissionEnergy = 0.5f + k;
        rim.Visible = fill.Visible = true;
    }

    public void Frame(double dt)
    {
        var d = (float)dt;
        for (var i = 0; i < lights.Length; i++)
        {
            if (glow[i].T <= 0) continue;
            glow[i].T -= dt;
            lights[i].Visible = glow[i].T > 0;
            lights[i].LightEnergy = glow[i].Power * (float)Math.Max(0, glow[i].T / glow[i].Max);
        }
        for (var i = 0; i < marks.Length; i++) if (markAge[i] > 0 && (markAge[i] -= dt) <= 0) marks[i].Visible = false;
        for (var i = usedRings; i < rings.Length; i++) if (rings[i].Rim.Visible) rings[i].Rim.Visible = rings[i].Fill.Visible = false;
        usedRings = 0;
        var o = 0;
        var kept = 0;
        for (var i = 0; i < n; i++)
        {
            ref var b = ref bits[i];
            var f = b.Max > 0 ? Math.Clamp(b.Life / b.Max, 0, 1) : 1;
            if (!b.Fixed)
            {
                b.V *= MathF.Exp(-b.Drag * d);
                b.V.Y -= b.Fall * d;
                b.P += b.V * d;
                b.Size += b.Grow * d;
                b.Turn += b.Spin * d;
            }
            var along = b.Shape == Streak ? b.V * 0.03f : b.Along;
            var size = b.Shape == Glow ? b.Size * (0.4f + 0.6f * f) : b.Size;
            data[o] = along.X; data[o + 1] = 0; data[o + 2] = 0; data[o + 3] = b.P.X;
            data[o + 4] = along.Y; data[o + 5] = size; data[o + 6] = 0; data[o + 7] = b.P.Y;
            data[o + 8] = along.Z; data[o + 9] = 0; data[o + 10] = 1; data[o + 11] = b.P.Z;
            data[o + 12] = b.C.R; data[o + 13] = b.C.G; data[o + 14] = b.C.B; data[o + 15] = f;
            data[o + 16] = b.Shape; data[o + 17] = b.Add; data[o + 18] = b.Turn; data[o + 19] = 0;
            o += Wide;
            b.Life -= d;
            if (b.Life > 0) bits[kept++] = b;
        }
        mm.VisibleInstanceCount = n;
        if (n > 0) RenderingServer.MultimeshSetBuffer(mm.GetRid(), data);
        n = kept;
    }
}
