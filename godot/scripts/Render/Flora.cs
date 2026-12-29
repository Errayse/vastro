using System;
using System.Collections.Generic;
using Godot;

namespace Vastro;

/// Трава, цветы и камешки: перенос src/game/render/flora.ts.
public static class Flora
{
    public static ArrayMesh Tuft()
    {
        List<Vector3> p = [], n = [];
        var rng = new Rng(7);
        for (var i = 0; i < 7; i++)
        {
            var a = i / 7.0 * U.Tau + rng.Next() * 0.8;
            var r = 0.04 + rng.Next() * 0.24;
            var h = 0.3 + rng.Next() * 0.42;
            var lean = 0.1 + rng.Next() * 0.24;
            var w = 0.022 + rng.Next() * 0.014;
            var turn = a + 1.2 + rng.Next();
            double dx = Math.Cos(a), dz = Math.Sin(a), sx = Math.Cos(turn) * w, sz = Math.Sin(turn) * w;
            Vector3 At(double f, double k)
            {
                var o = r + lean * f * f;
                var wide = 1 - f * 0.35;
                return new((float)(dx * o + sx * k * wide), (float)(h * (f - 0.12 * f * f)), (float)(dz * o + sz * k * wide));
            }
            Vector3 a0 = At(0, -1), a1 = At(0, 1), b0 = At(0.58, -1), b1 = At(0.58, 1), tip = At(1, 0);
            foreach (var q in new[] { a0, b1, a1, a0, b0, b1, b0, tip, b1 })
            {
                p.Add(q);
                var s = 0.45 + q.Y * 0.5;
                n.Add(new Vector3((float)(dx * s), 1, (float)(dz * s)).Normalized());
            }
        }
        return Build(p, n, null, null);
    }

    public static ArrayMesh Build(List<Vector3> p, List<Vector3> n, List<Color>? c, List<Vector2>? uv2, int[]? index = null)
    {
        var a = new Godot.Collections.Array();
        a.Resize((int)Mesh.ArrayType.Max);
        a[(int)Mesh.ArrayType.Vertex] = p.ToArray();
        a[(int)Mesh.ArrayType.Normal] = n.ToArray();
        if (c != null) a[(int)Mesh.ArrayType.Color] = c.ToArray();
        if (uv2 != null) a[(int)Mesh.ArrayType.TexUV2] = uv2.ToArray();
        if (index != null) a[(int)Mesh.ArrayType.Index] = index;
        var m = new ArrayMesh();
        m.AddSurfaceFromArrays(Mesh.PrimitiveType.Triangles, a);
        return m;
    }

    /// Колокольчики Садов: стебель кланяется, под ним горит чашечка.
    public static ArrayMesh Bells(int leaf, int bloom)
    {
        List<Vector3> p = [], n = [];
        List<Color> c = [];
        List<Vector2> g = [];
        void Skin((Vector3[] P, Color C, float Glow)[] rings)
        {
            for (var i = 0; i + 1 < rings.Length; i++)
            {
                var count = rings[i].P.Length;
                for (var k = 0; k < count; k++)
                {
                    var j = (k + 1) % count;
                    foreach (var (r, q) in new[] { (rings[i], k), (rings[i], j), (rings[i + 1], k), (rings[i], j), (rings[i + 1], j), (rings[i + 1], k) })
                    {
                        var mid = Vector3.Zero;
                        foreach (var v in r.P) mid += v / count;
                        var o = r.P[q] - mid;
                        p.Add(r.P[q]);
                        n.Add(o.LengthSquared() > 1e-8f ? (o.Normalized() + new Vector3(0, 0.35f, 0)).Normalized() : Vector3.Up);
                        c.Add(r.C);
                        g.Add(new(r.Glow, 0));
                    }
                }
            }
        }
        static Vector3[] Ring(Vector3 at, double r, int sides, double wave = 0)
        {
            var o = new Vector3[sides];
            for (var k = 0; k < sides; k++) o[k] = at + new Vector3((float)(Math.Cos(k / (double)sides * U.Tau) * r), (float)(k % 2 == 1 ? wave : -wave), (float)(Math.Sin(k / (double)sides * U.Tau) * r));
            return o;
        }
        static Color Dim(int color, double k) { var v = U.Lin(color); return new((float)(v.R * k), (float)(v.G * k), (float)(v.B * k)); }
        var rng = new Rng(31);
        for (var i = 0; i < 3; i++)
        {
            var a = i / 3.0 * U.Tau + rng.Next();
            var h = 0.62 * rng.Range(0.7, 1.15);
            double x = Math.Cos(a) * 0.1, z = Math.Sin(a) * 0.1, lean = rng.Range(0.08, 0.2);
            Vector3 V(double k, double y) => new((float)(x * k), (float)y, (float)(z * k));
            var head = V(1 + lean * 9, h);
            var tip = head + new Vector3((float)(Math.Cos(a) * 0.07), (float)(-h * 0.03), (float)(Math.Sin(a) * 0.07));
            Vector3[] line = [V(1, 0), V(1.4, h * 0.45), V(1 + lean * 6, h * 0.85), head, tip];
            var stem = new (Vector3[], Color, float)[line.Length];
            for (var k = 0; k < line.Length; k++)
            {
                var f = k / (line.Length - 1.0);
                stem[k] = (Ring(line[k], 0.012 - 0.006 * f, 3), Dim(leaf, 0.45 + 0.55 * f), 0);
            }
            Skin(stem);
            Vector3 D(double y) => tip - new Vector3(0, (float)y, 0);
            Skin([(Ring(D(0), 0.008, 6), Dim(leaf, 1), 0), (Ring(D(0.025), 0.034, 6), Dim(bloom, 0.75), 0.25f), (Ring(D(0.075), 0.042, 6), Dim(bloom, 1), 0.5f), (Ring(D(0.115), 0.062, 6, 0.012), Dim(bloom, 1.25), 0.9f)]);
        }
        return Build(p, n, c, g);
    }

    /// Обкатанный камень с парой сколов.
    public static ArrayMesh Pebble()
    {
        var s = new SphereMesh { Radius = 1, Height = 2, RadialSegments = 12, Rings = 7 }.GetMeshArrays();
        var p = s[(int)Mesh.ArrayType.Vertex].AsVector3Array();
        var noise = new Noise(77);
        Vector3[] cuts = [new(0.6f, 0.7f, 0.2f), new(-0.7f, 0.4f, 0.5f), new(0.1f, 0.5f, -0.9f), new(-0.2f, 0.95f, -0.1f)];
        for (var i = 0; i < p.Length; i++)
        {
            var v = p[i];
            for (var k = 0; k < cuts.Length; k++)
            {
                var c = cuts[k].Normalized();
                var over = v.Dot(c) - (0.74f + k * 0.04f);
                if (over > 0) v -= c * over;
            }
            v *= (float)(1 + noise.At(v.X * 1.7 + v.Z, v.Y * 1.7 - v.Z) * 0.14);
            p[i] = new(v.X, v.Y * 0.62f, v.Z * 0.86f);
        }
        s[(int)Mesh.ArrayType.Vertex] = p;
        var m = new ArrayMesh();
        m.AddSurfaceFromArrays(Mesh.PrimitiveType.Triangles, s);
        var st = new SurfaceTool();
        st.CreateFrom(m, 0);
        st.GenerateNormals();
        return st.Commit();
    }
}
