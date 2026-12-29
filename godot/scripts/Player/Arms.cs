using System;
using System.Collections.Generic;
using System.Linq;
using Godot;

namespace Vastro;

/// Как сжата рука: по три сгиба на палец от указательного и большой палец отдельно.
public sealed record Grip(double[][] F, double[] T, double Spread)
{
    private static Grip Same(double a, double b, double c, double spread, double[] t) => new([[a, b, c], [a, b, c], [a, b, c], [a, b, c]], t, spread);
    public static readonly Grip
        Trigger = new([[0.45, 0.95, 0.45], [1.15, 1.35, 0.7], [1.2, 1.38, 0.72], [1.25, 1.4, 0.75]], [0.55, -0.35, 0.5, 0.45], 0),
        Fist = Same(1.15, 1.38, 0.72, 0, [0.75, -0.5, 0.6, 0.6]),
        Under = new([[0.5, 0.72, 0.4], [0.48, 0.72, 0.42], [0.5, 0.74, 0.42], [0.56, 0.76, 0.42]], [0.1, 0.1, 0.25, 0.2], 0.08),
        Cup = new([[0.95, 0.95, 0.5], [0.98, 0.98, 0.5], [1, 1, 0.5], [1.05, 1, 0.5]], [0.35, -0.3, 0.3, 0.3], 0),
        Loose = new([[0.3, 0.45, 0.25], [0.42, 0.55, 0.3], [0.52, 0.62, 0.35], [0.6, 0.7, 0.4]], [0.15, 0, 0.2, 0.2], 0.05),
        Open = new([[-0.05, 0.3, 0.2], [-0.12, 0.25, 0.18], [-0.05, 0.3, 0.2], [0.05, 0.4, 0.25]], [-0.35, 0.3, 0.1, 0.1], 0.3),
        Pinch = new([[0.75, 0.8, 0.4], [0.8, 0.85, 0.45], [0.95, 0.95, 0.5], [1.05, 1, 0.55]], [0.5, -0.1, 0.35, 0.3], 0);
}

/// Рука Канонира: фарфоровые пальцы, латунные суставы, кожаный манжет. Перенос src/game/render/arms.ts.
/// Кости жёсткие, поэтому вместо скелета каждая кость просто свой узел.
public partial class Arm : Node3D
{
    private const int Upper = 0, Fore = 1, Hand = 2, Finger = 3, Thumb = 15, Bones = 18;
    private const int Porcelain = 0xe9e2d8, Brass = 0xb8813c, Cloth = 0x6a3420, Trim = 0x3e1c12;
    private const float UpperLen = 0.3f, ForeLen = 0.27f;
    private static readonly (float Y, float Z)[] Roots = [(0.0295f, 0.083f), (0.0102f, 0.087f), (-0.0092f, 0.085f), (-0.0275f, 0.079f)];
    private static readonly float[][] Lengths = [[0.037f, 0.025f, 0.02f], [0.041f, 0.028f, 0.021f], [0.038f, 0.026f, 0.02f], [0.03f, 0.02f, 0.018f]];
    private static readonly float[] Thick = [0.0098f, 0.0101f, 0.0096f, 0.0086f], ThumbLen = [0.034f, 0.031f, 0.025f];
    private static readonly Vector3 ThumbRoot = new(-0.007f, 0.021f, -0.024f), Palm = new(-0.034f, 0, -0.064f), Flat = new(-0.019f, 0, -0.066f);
    private static readonly Quaternion ThumbWay = new(new Vector3(0, 0, -1), new Vector3(-0.42f, 0.62f, -0.66f).Normalized());

    private readonly Node3D[] bones = new Node3D[Bones];
    private readonly int side;
    private readonly double[] bends = new double[17];

    // ---- форма

    private sealed class Skin { public readonly List<Vector3> P = []; public readonly List<Color> C = []; public readonly List<int> I = []; public readonly List<Vector3> N = []; }
    private readonly record struct Ring(double Z, double H, double W, double Ox = 0, double Oy = 0);

    /// Замкнутая кожа поверх сечений.
    private static void Loft(Skin s, Ring[] rings, double square, int color, int sides = 14, Func<int, double>? dim = null)
    {
        var start = s.P.Count;
        var c = U.Lin(color);
        Color Shade(int i) { var k = (float)(dim?.Invoke(i) ?? 1); return new(c.R * k, c.G * k, c.B * k); }
        for (var i = 0; i < rings.Length; i++)
        {
            for (var q = 0; q < sides; q++)
            {
                var a = q / (double)sides * U.Tau;
                var r = Math.Pow(Math.Pow(Math.Abs(Math.Cos(a)), square) + Math.Pow(Math.Abs(Math.Sin(a)), square), -1 / square);
                s.P.Add(new((float)(Math.Cos(a) * r * rings[i].W + rings[i].Ox), (float)(Math.Sin(a) * r * rings[i].H + rings[i].Oy), (float)-rings[i].Z));
                s.C.Add(Shade(i));
            }
        }
        var idx = new List<int>();
        for (var i = 0; i + 1 < rings.Length; i++)
        {
            for (var q = 0; q < sides; q++)
            {
                int a = start + i * sides + q, b = start + i * sides + (q + 1) % sides;
                idx.AddRange([a, a + sides, b, b, a + sides, b + sides]);
            }
        }
        foreach (var (i, turn) in new[] { (0, true), (rings.Length - 1, false) })
        {
            var mid = s.P.Count;
            s.P.Add(new((float)rings[i].Ox, (float)rings[i].Oy, (float)-rings[i].Z));
            s.C.Add(Shade(i));
            for (var q = 0; q < sides; q++)
            {
                int a = start + i * sides + q, b = start + i * sides + (q + 1) % sides;
                idx.AddRange(turn ? [mid, a, b] : [mid, b, a]);
            }
        }
        var n = new Vector3[s.P.Count - start];
        for (var k = 0; k < idx.Count; k += 3)
        {
            var f = (s.P[idx[k + 1]] - s.P[idx[k]]).Cross(s.P[idx[k + 2]] - s.P[idx[k]]);
            for (var j = 0; j < 3; j++) n[idx[k + j] - start] += f;
        }
        s.N.AddRange(n.Select(v => v.LengthSquared() > 0 ? v.Normalized() : Vector3.Up));
        s.I.AddRange(idx);
    }
    private static void Ball(Skin s, double r, int color, double x = 0, double y = 0, double z = 0, int detail = 12)
    {
        var rows = (int)Math.Ceiling(detail * 0.7);
        var start = s.P.Count;
        var c = U.Lin(color);
        for (var i = 0; i <= rows; i++)
        {
            for (var q = 0; q <= detail; q++)
            {
                double a = i / (double)rows * Math.PI, b = q / (double)detail * U.Tau;
                var n = new Vector3((float)(Math.Sin(a) * Math.Cos(b)), (float)Math.Cos(a), (float)(Math.Sin(a) * Math.Sin(b)));
                s.P.Add(n * (float)r + new Vector3((float)x, (float)y, (float)z));
                s.N.Add(n);
                s.C.Add(c);
            }
        }
        for (var i = 0; i < rows; i++)
        {
            for (var q = 0; q < detail; q++)
            {
                var a = start + i * (detail + 1) + q;
                var b = a + detail + 1;
                s.I.AddRange([a, a + 1, b, a + 1, b + 1, b]);
            }
        }
    }

    private static Skin[] Shape()
    {
        const double sq = 2.6;
        var parts = Enumerable.Range(0, Bones).Select(_ => new Skin()).ToArray();
        Loft(parts[Hand], [new(-0.006, 0.0175, 0.0135), new(0.004, 0.0215, 0.015), new(0.018, 0.028, 0.0168, -0.001, 0.001), new(0.036, 0.0355, 0.0178, -0.001, 0.001), new(0.058, 0.0392, 0.0168), new(0.074, 0.0398, 0.0148), new(0.084, 0.0385, 0.012), new(0.0885, 0.035, 0.0075)], sq, Porcelain, 22, i => i is 0 or 7 ? 0.7 : 1);
        Loft(parts[Hand], [new(0.008, 0.006, 0.006, -0.009, 0.016), new(0.016, 0.0125, 0.0115, -0.0105, 0.017), new(0.034, 0.0145, 0.013, -0.012, 0.018), new(0.05, 0.011, 0.01, -0.01, 0.018), new(0.058, 0.005, 0.005, -0.008, 0.018)], 2.2, Porcelain, 12);
        void Bone(double len, double r, int at, bool tip)
        {
            var w = r * 0.94;
            Loft(parts[at], tip
                ? [new(0.001, r * 0.62, w * 0.62), new(len * 0.1, r * 0.95, w * 0.95), new(len * 0.4, r * 0.97, w * 0.96), new(len * 0.72, r * 0.84, w * 0.82), new(len * 0.92, r * 0.56, w * 0.52), new(len, r * 0.2, w * 0.2)]
                : [new(0.001, r * 0.62, w * 0.62), new(len * 0.1, r * 0.97, w * 0.97), new(len * 0.35, r * 1.02, w), new(len * 0.65, r * 0.95, w * 0.95), new(len * 0.9, r * 0.93, w * 0.93), new(len * 0.99, r * 0.62, w * 0.62)],
                sq, Porcelain, 12, i => i is 0 or 5 ? 0.62 : 1);
        }
        for (var f = 0; f < 4; f++)
        {
            for (var j = 0; j < 3; j++)
            {
                var r = Thick[f] * new[] { 1, 0.94, 0.87 }[j];
                var at = Finger + f * 3 + j;
                Bone(Lengths[f][j], r, at, j == 2);
                Ball(parts[at], r * (j > 0 ? 0.8 : 0.96), Brass, detail: 10);
            }
        }
        for (var j = 0; j < 3; j++)
        {
            var r = new[] { 0.0122, 0.0112, 0.0104 }[j];
            Bone(ThumbLen[j], r, Thumb + j, j == 2);
            if (j > 0) Ball(parts[Thumb + j], r * 0.84, Brass, detail: 10);
        }
        const double E = ForeLen;
        var fore = parts[Fore];
        Ring At(double d, double h, double w = -1) => new(E - d, h, w < 0 ? h : w);
        void Hoop(double d, double r, double thick, int color) => Loft(fore, [At(d + thick, r * 0.97), At(d + thick * 0.85, r + 0.003), At(d + thick * 0.15, r + 0.003), At(d, r * 0.97)], 2, color, 24);
        Ball(fore, 0.0185, Brass, 0, 0, -E, 16);
        Loft(fore, [At(E, 0.028), At(E - 0.02, 0.033), At(0.19, 0.0355, 0.034), At(0.12, 0.031, 0.029), At(0.05, 0.0225, 0.021), At(0.018, 0.0195, 0.018), At(0.012, 0.014)], 2.2, Porcelain, 18);
        Loft(fore, [At(0.088, 0.03), At(0.09, 0.0485), At(0.086, 0.0505), At(0.05, 0.041), At(0.024, 0.0345), At(0.014, 0.0315), At(0.012, 0.021)], 2.1, Cloth, 26, i => new[] { 0.4, 0.75, 1.1, 1, 0.95, 0.85, 0.4 }[i]);
        Hoop(0.078, 0.0482, 0.009, Trim);
        Hoop(0.015, 0.0325, 0.006, Trim);
        for (var i = 0; i < 2; i++) Ball(fore, 0.0042, Brass, 0.0385 - i * 0.0005, 0.012 - i * 0.024, -E + 0.045, 8);
        Ball(fore, 0.031, Brass, detail: 16);
        Loft(parts[Upper], [new(0, 0.044, 0.042), new(0.1, 0.044, 0.042), new(UpperLen - 0.06, 0.038, 0.036), new(UpperLen - 0.02, 0.034, 0.032), new(UpperLen - 0.012, 0.024, 0.024)], 2.1, Cloth, 18);
        return parts;
    }

    public Arm(bool left, Material mat)
    {
        side = left ? -1 : 1;
        var shape = Shape();
        for (var i = 0; i < Bones; i++)
        {
            var s = shape[i];
            // Левая рука отражение правой. У Godot лицевые грани обходят по часовой стрелке.
            var idx = s.I.ToArray();
            if (!left) for (var k = 0; k < idx.Length; k += 3) (idx[k + 1], idx[k + 2]) = (idx[k + 2], idx[k + 1]);
            else for (var k = 0; k < s.P.Count; k++) { s.P[k] = s.P[k] * new Vector3(-1, 1, 1); s.N[k] = s.N[k] * new Vector3(-1, 1, 1); }
            bones[i] = new MeshInstance3D { Mesh = Flora.Build(s.P, s.N, s.C, null, idx), MaterialOverride = mat, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off, Layers = 2, ExtraCullMargin = 50 };
        }
        AddChild(bones[Upper]);
        AddChild(bones[Fore]);
        AddChild(bones[Hand]);
        for (var f = 0; f < 4; f++)
        {
            bones[Finger + f * 3].Position = new(0, Roots[f].Y, -Roots[f].Z);
            bones[Hand].AddChild(bones[Finger + f * 3]);
            for (var j = 1; j < 3; j++)
            {
                bones[Finger + f * 3 + j].Position = new(0, 0, -Lengths[f][j - 1]);
                bones[Finger + f * 3 + j - 1].AddChild(bones[Finger + f * 3 + j]);
            }
        }
        bones[Thumb].Position = ThumbRoot * new Vector3(side, 1, 1);
        bones[Hand].AddChild(bones[Thumb]);
        for (var j = 1; j < 3; j++)
        {
            bones[Thumb + j].Position = new(0, 0, -ThumbLen[j - 1]);
            bones[Thumb + j - 1].AddChild(bones[Thumb + j]);
        }
        Close(Grip.Loose, 1);
    }

    /// Сгибает пальцы на долю `k` пути.
    public void Close(Grip g, double k)
    {
        double To(int i, double v) => bends[i] += (v - bends[i]) * k;
        var wideAll = To(16, g.Spread);
        for (var f = 0; f < 4; f++)
        {
            var wide = wideAll * (f == 0 ? 1 : f == 1 ? 0.25 : f == 2 ? -0.45 : -1.2);
            for (var j = 0; j < 3; j++) bones[Finger + f * 3 + j].Rotation = new((float)(j > 0 ? 0 : wide), (float)(To(f * 3 + j, g.F[f][j]) * side), 0);
        }
        double turn = To(12, g.T[0]), lift = To(13, g.T[1]), b1 = To(14, g.T[2]), b2 = To(15, g.T[3]);
        var q = ThumbWay;
        if (side < 0) q = new Quaternion(q.X, -q.Y, -q.Z, q.W);
        bones[Thumb].Quaternion = q * new Quaternion(Vector3.Up, (float)turn * side) * new Quaternion(Vector3.Right, (float)lift);
        bones[Thumb + 1].Rotation = new(0, (float)b1 * side, 0);
        bones[Thumb + 2].Rotation = new(0, (float)b2 * side, 0);
    }

    private static Quaternion Toward(Vector3 from, Vector3 to) => Basis.LookingAt(to - from, Math.Abs((to - from).Normalized().Y) > 0.999f ? Vector3.Right : Vector3.Up).GetRotationQuaternion();

    /// `p`: где ладонь держит, `q`: поворот кисти. Локоть находит себе место сам.
    public void Reach(Vector3 p, Quaternion q, Vector3 shoulder, bool flat)
    {
        q = q.Normalized();
        var palm = flat ? Flat : Palm;
        palm.X *= side;
        var hand = p - q * palm;
        bones[Hand].Quaternion = q;
        bones[Hand].Position = hand;
        const float a = UpperLen, b = ForeLen, max = (a + b) * 0.985f;
        var way = hand - shoulder;
        var d = way.Length();
        if (d > max)
        {
            shoulder += way * ((d - max) / d);
            d = max;
        }
        way = way.Normalized();
        d = Math.Max(d, 0.06f);
        var along = (a * a - b * b + d * d) / (2 * d);
        var off = MathF.Sqrt(Math.Max(0, a * a - along * along));
        var drop = new Vector3(0.45f * side, -1, 0.1f);
        drop = (drop - way * drop.Dot(way)).Normalized();
        var elbow = shoulder + way * along + drop * off;
        bones[Upper].Position = shoulder;
        bones[Upper].Quaternion = Toward(shoulder, elbow);
        bones[Fore].Position = elbow;
        bones[Fore].Quaternion = Toward(elbow, hand);
    }
    public Vector3 PalmAt
    {
        get
        {
            var o = Palm;
            o.X *= side;
            return bones[Hand].Position + bones[Hand].Quaternion * o;
        }
    }
}
