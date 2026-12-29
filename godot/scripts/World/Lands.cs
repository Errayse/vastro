using System;
using System.Collections.Generic;
using System.Linq;
using static Vastro.U;

namespace Vastro;

public sealed class Place(string k, double x, double z, double r)
{
    public string K = k;
    public readonly double X = x, Z = z;
    public double R = r, H;
}
public sealed record Ground(float[] Heights, float[]? Roof, float[] Trail, List<Place> Places, List<(int A, int B)> Links);

/// Земля острова: перенос src/game/world/lands.ts строка в строку.
public static class Lands
{
    public const double Cell = 1.75, ArenaR = 28, Void = -75, Climb = 1.1;
    private const double MaxHalf = 490, RingR = 91, Tunnel = 8, Pull = 90;
    private const int Block = 16;

    public static double ScaleOf(Level l) => (l.Size ?? "medium") switch { "small" => 1.5, "medium" => 2.2, "large" => 3, _ => 3.7 };
    public static int GridOf(Level l) => 2 * (int)Math.Ceiling(Math.Min(MaxHalf, 113 * ScaleOf(l) + 72) / Cell) + 1;
    public static double HalfOf(int grid) => (grid - 1) * Cell / 2;

    private sealed record Land(int Spots, double Gap, double Reach, double Road, double Bank, double Apron, int[] Loops, int Trees,
        Func<Ctx, double, double, double> Route, Func<Ctx, double, double, double, double, double> Base);
    private struct Pit { public double X, Z, R; }
    private sealed class Ctx
    {
        public required Rng Rng;
        public required Noise Noise;
        public required Biome Biome;
        public double Scale, Half, Peak, Tall;
        public List<Place> Places = [], Close = [];
        public List<Pit> Craters = [], Pits = [];
    }

    public static int TreesOf(string land) => All[land].Trees;

    private static double Shore(Ctx c, double x, double z, double r, double wild)
    {
        var d = Hypot(x, z);
        if (d == 0) d = 1;
        return d / Math.Min(c.Half - 14, r * c.Scale + c.Noise.Fbm(x / d * 1.4 + 5, z / d * 1.4 - 3, 3) * wild);
    }
    private static double Cut(double h, double e) => Lerp(h, Void, Math.Pow(Smooth(0.95, 1.12, e), 0.8));
    private static double Hills(Ctx c, double x, double z)
    {
        var (amp, step, freq, bump, _) = c.Biome.Land;
        var v = Clamp01(c.Noise.Fbm(x * freq + 3, z * freq - 7, 4) * 0.95 + 0.42) * amp;
        var h = v;
        if (step > 0)
        {
            var q = Math.Floor(v / step);
            h = (q + Smooth(0.62, 0.98, v / step - q)) * step;
        }
        foreach (var o in c.Pits)
        {
            var d = Hypot(x - o.X, z - o.Z) / o.R;
            if (d < 1.5) h += (d < 1 ? (d * d - 0.62) * 0.36 : 0.137 * (1 - Smooth(1, 1.5, d))) * o.R;
        }
        return h * c.Tall + c.Noise.Fbm(x * 0.05, z * 0.05, 3) * bump;
    }
    private static double Swell(Ctx c, double x, double z) => c.Noise.Fbm(x * 0.0055 + 40, z * 0.0055 - 11, 2) * 26 * Math.Sqrt(c.Scale - 1) * c.Tall;
    private static double Pierce(Ctx c, double x, double z, double d, double h) =>
        Lerp(h, Void, Smooth(0.3, 0.37, c.Noise.Fbm(x * 0.009 - 70, z * 0.009 + 33, 3)) * Smooth(17, 27, d));
    private static double Cone(Ctx c, double x, double z) => c.Peak * Math.Pow(Clamp01(1 - Hypot(x, z) / (122 * c.Scale)), 1.15);

    private static readonly Dictionary<string, Land> All = new()
    {
        ["hills"] = new(5, 38, 92, 3.5, 9, 15, [0, 2, 5], 120,
            (c, x, z) => 6 + Hills(c, x, z) + Swell(c, x, z),
            (c, x, z, d, _) => Cut(Pierce(c, x, z, d, Math.Max(1, 6 + Hills(c, x, z) + Swell(c, x, z))), Shore(c, x, z, 106, 58))),
        ["mountains"] = new(5, 40, 92, 5.5, 5, 7, [0, 1, 2], 110,
            (c, x, z) => 3 + Cone(c, x, z),
            (c, x, z, _, _) =>
            {
                var f = 0.021 / Math.Pow(c.Scale, 0.45);
                var ridge = 1 - Math.Abs(c.Noise.Fbm(x * f, z * f, 4)) * 2.8;
                return Cut(Math.Max(1.5, Cone(c, x, z) + ridge * 17 * Math.Pow(c.Scale, 0.4) * c.Tall - 3), Shore(c, x, z, 111, 40));
            }),
        ["forest"] = new(7, 33, 98, 3.6, 6, 9, [2, 5, 8], 300,
            (c, x, z) => 6 + c.Noise.Fbm(x * 0.013, z * 0.013, 2) * 16 * c.Tall + Swell(c, x, z),
            (c, x, z, d, _) => Cut(Pierce(c, x, z, d, Math.Max(1, 6.5 + Swell(c, x, z) + (c.Noise.Fbm(x * 0.013, z * 0.013, 2) * 16 + c.Noise.Fbm(x * 0.045, z * 0.045, 3) * 5) * c.Tall)), Shore(c, x, z, 107, 58))),
        ["canyon"] = new(7, 35, 92, 7, 4, 4, [1, 4, 7], 100,
            (c, x, z) => 4 + c.Noise.Fbm(x * 0.012, z * 0.012, 2) * 9,
            (c, x, z, d, h) =>
            {
                var top = 25 * c.Tall + Round(c.Noise.Fbm(x * 0.02, z * 0.02, 3) * 5) * 4;
                var wall = Smooth(9, 15, d + c.Noise.Fbm(x * 0.05, z * 0.05, 3) * 8);
                return Cut(Lerp(h, Math.Max(h + 9, top), wall), Shore(c, x, z, 113, 36));
            }),
        ["archipelago"] = new(7, 42, 101, 3.3, 1.6, 9, [1, 3, 5], 100,
            (c, x, z) => 10 + c.Noise.At(x * 0.03, z * 0.03) * 10 * c.Tall,
            (c, x, z, _, _) =>
            {
                double best = -1, h = 0;
                foreach (var p in c.Close)
                {
                    var v = 1 - Fast(x - p.X, z - p.Z) / ((p.R + 11) * Math.Pow(c.Scale, 0.35) + c.Noise.Fbm(x * 0.045 + p.X, z * 0.045 + p.Z, 3) * 18);
                    if (v > best) (best, h) = (v, p.H);
                }
                return Lerp(Void, h + c.Noise.Fbm(x * 0.05, z * 0.05, 3) * 5, Smooth(-0.05, 0.1, best));
            }),
        ["ring"] = new(7, 34, 96, 4.6, 2.4, 6, [0, 1, 2], 110,
            (c, x, z) => 10 + c.Noise.Fbm(x * 0.016, z * 0.016, 2) * 20 * c.Tall,
            (c, x, z, _, _) =>
            {
                var d = Hypot(x, z);
                var w = c.Noise.Fbm(x * 0.022, z * 0.022, 3);
                var band = Math.Abs(d - RingR * c.Scale + w * 14) - (22 * Math.Pow(c.Scale, 0.6) - w * 9);
                var core = d - ArenaR - 5 - w * 6;
                var edge = Math.Min(Smooth(0, 8, band), Smooth(0, 6, core));
                foreach (var p in c.Close) if (edge > 0) edge = Math.Min(edge, Smooth(0, 7, Fast(x - p.X, z - p.Z) - p.R - 9 - w * 12));
                return Lerp(9 + c.Noise.Fbm(x * 0.03, z * 0.03, 4) * 15 * c.Tall, Void, edge);
            }),
        ["cave"] = new(8, 41, 94, 5, 4, 5, [1, 4, 7], 70,
            (c, x, z) => 14 + c.Noise.Fbm(x * 0.012, z * 0.012, 2) * 22 * c.Tall,
            (c, x, z, d, h) => h + c.Noise.Fbm(x * 0.06, z * 0.06, 2) * 1.6 + Smooth(7, 16, d + c.Noise.Fbm(x * 0.05, z * 0.05, 3) * 11) * 62),
    };

    private static double Vault(Place p) => p.K switch { "gate" => 36, "beacon" => 20, "tram" => 15, _ => 8 + p.R * 0.7 };
    private static double Away(Place a, Place b) => Hypot(a.X - b.X, a.Z - b.Z);
    private static Place Polar(string k, double a, double d, double r) => new(k, Math.Cos(a) * d, Math.Sin(a) * d, r);

    private static (List<Place>, List<(int, int)>) ClimbRoads(Ctx c, double reach)
    {
        var rng = c.Rng;
        var a0 = rng.Next() * Tau;
        List<Place> places = [Polar("gate", 0, 0, ArenaR), Polar("tram", a0, reach, 14)];
        List<(int, int)> links = [];
        var all = (int)Round(8 * Math.Pow(c.Scale, 0.85));
        var left = (int)Round(all * (rng.Next() < 0.5 ? 0.4 : 0.5));
        var span = rng.Range(0.42, 0.58);
        var top = 60 * Math.Pow(c.Scale, 0.55);
        foreach (var (dir, n, arc) in new[] { (1, left, span), (-1, all - left, 0.94 - span) })
        {
            var prev = 1;
            for (var i = 1; i <= n; i++)
            {
                var k = (double)i / n;
                places.Add(Polar("spot", a0 + dir * Tau * arc * k + rng.Range(-0.05, 0.05), Lerp(reach, top, Math.Pow(k, 1.25)), 9));
                links.Add((prev, places.Count - 1));
                prev = places.Count - 1;
            }
            links.Add((prev, 0));
        }
        return (places, links);
    }

    private static void ReachAll(List<Place> places, List<(int, int)> links, List<int> joined, Func<int, bool>? bar = null)
    {
        // Порядок обхода Map в JavaScript: порядок первой вставки ключа.
        List<int> order = [];
        Dictionary<int, (int I, double D)> from = [];
        void Near(int i)
        {
            for (var j = 0; j < places.Count; j++)
            {
                if (joined.Contains(j) || (bar?.Invoke(i) ?? false)) continue;
                var d = Away(places[i], places[j]);
                if (from.TryGetValue(j, out var was))
                {
                    if (d < was.D) from[j] = (i, d);
                }
                else
                {
                    from[j] = (i, d);
                    order.Add(j);
                }
            }
        }
        foreach (var i in joined.ToArray()) Near(i);
        while (order.Count > 0)
        {
            var best = order[0];
            foreach (var k in order) if (from[k].D < from[best].D) best = k;
            links.Add((from[best].I, best));
            from.Remove(best);
            order.Remove(best);
            joined.Add(best);
            Near(best);
        }
    }

    private struct Road { public Place A, B; public double L, Dx, Dz, Free; }

    public static Ground Lay(Level level, Biome biome, Rng rng, Noise noise)
    {
        var land = All[level.Land];
        var grid = GridOf(level);
        var half = HalfOf(grid);
        var scale = ScaleOf(level);
        var tall = level.Relief == "low" ? 0.7 : level.Relief == "high" ? 1.25 : 1;
        var c = new Ctx { Rng = rng, Noise = noise, Biome = biome, Scale = scale, Half = half, Tall = tall, Peak = 54 * tall * Math.Pow(scale, 0.6) };
        var reach = Math.Min(land.Reach * scale, half - 38);
        var amount = level.Paths == "few" ? 0 : level.Paths == "many" ? 2 : 1;
        List<(int A, int B)> links = [];
        double Cost(int i, int j) => Away(c.Places[i], c.Places[j]);
        bool Joined(int i, int j) => links.Any(l => (l.A == i && l.B == j) || (l.A == j && l.B == i));
        var spread = Math.Pow(scale, 0.35);
        var want = (int)Round((5 + land.Spots) * Math.Pow(scale, 1.15));
        void Fill(int n, Func<Place> at)
        {
            for (var tries = 0; tries < 9000 && c.Places.Count < n; tries++)
            {
                var p = at();
                var gap = land.Gap * spread * (1 - tries / 21000.0);
                if (c.Places.All(q => Away(q, p) > gap + (q.R - 9) * 0.8)) c.Places.Add(p);
            }
        }
        var cave = level.Land == "cave";
        Place Anywhere()
        {
            var a = rng.Next() * Tau;
            var d = Math.Sqrt(rng.Next()) * reach;
            return Polar("spot", a, d, cave ? rng.Range(10, 23) : 9);
        }
        void Loops(int n)
        {
            List<(int, int)> spare = [];
            for (var i = 0; i < c.Places.Count; i++) for (var j = i + 1; j < c.Places.Count; j++) if (!Joined(i, j) && Cost(i, j) < 85 * spread) spare.Add((i, j));
            spare = [.. spare.OrderBy(s => Cost(s.Item1, s.Item2))];
            var pick = spare.Take(n * 2).ToList();
            links.AddRange(pick.Count < n * 2 ? spare.Take(n) : pick.Where((_, i) => i % 2 == 0));
        }
        var extra = (int)Round(land.Loops[amount] * Math.Pow(scale, 1.15));

        if (level.Land == "mountains")
        {
            (c.Places, var made) = ClimbRoads(c, reach);
            links = made;
            var own = Enumerable.Range(0, c.Places.Count).ToList();
            Fill(want, Anywhere);
            ReachAll(c.Places, links, own, i => i == 0);
            Loops(extra);
        }
        else if (level.Land == "ring")
        {
            var a0 = rng.Next() * Tau;
            var mid = RingR * scale;
            c.Places.Add(Polar("gate", 0, 0, ArenaR));
            c.Places.Add(Polar("tram", a0, mid, 14));
            var inner = scale > 1.3 ? (int)Round(3 * scale) : 0;
            Fill(want - inner, () =>
            {
                var a = rng.Next() * Tau;
                return Polar("spot", a, mid + rng.Range(-7, 7) * scale, 9);
            });
            var ring = Enumerable.Range(1, c.Places.Count - 1).OrderBy(i => Math.Atan2(c.Places[i].Z, c.Places[i].X)).ToList();
            for (var k = 0; k < ring.Count; k++) links.Add((ring[k], ring[(k + 1) % ring.Count]));
            var ends = ring.Where(i => i != 1).ToList();
            var turn = (int)Math.Floor(rng.Next() * ends.Count);
            var n = Math.Max(2 + amount, inner / 2);
            for (var k = 0; k < n; k++)
            {
                var i = ends[(turn + k * ends.Count / n) % ends.Count];
                var a = Math.Atan2(c.Places[i].Z, c.Places[i].X);
                for (var s = 0; s < (inner > 0 ? 2 : 0); s++)
                {
                    c.Places.Add(Polar("spot", a + rng.Range(-0.22, 0.22), ArenaR + 12 + (mid - ArenaR - 24) * (s > 0 ? 0.33 : 0.66), 9));
                    links.Add((i, c.Places.Count - 1));
                    i = c.Places.Count - 1;
                }
                if (!Joined(i, 0)) links.Add((i, 0));
            }
        }
        else
        {
            var a0 = rng.Next() * Tau;
            var ga = a0 + Math.PI + rng.Range(-1.2, 1.2);
            c.Places.Add(Polar("gate", ga, rng.Next() * 58 * scale, ArenaR));
            c.Places.Add(Polar("tram", a0, reach, 14));
            Fill(want, Anywhere);
            ReachAll(c.Places, links, [0]);
            Loops(extra);
        }

        for (var b = 0; b < 3; b++)
        {
            var main = c.Places.Where(p => p.K != "spot").ToList();
            Place? best = null;
            double far = -1;
            foreach (var p in c.Places)
            {
                var d = p.K == "spot" ? main.Min(q => Away(p, q)) : -1;
                if (d > far) (far, best) = (d, p);
            }
            if (best != null) (best.K, best.R) = ("beacon", 14);
        }
        static int Rank(string k) => k switch { "gate" => 0, "tram" => 1, "beacon" => 2, "haven" => 3, _ => 4 };
        var order = Enumerable.Range(0, c.Places.Count).OrderBy(i => Rank(c.Places[i].K)).ThenBy(i => i).ToList();
        links = [.. links.Select(l => (order.IndexOf(l.A), order.IndexOf(l.B)))];
        c.Places = [.. order.Select(i => c.Places[i])];

        for (var i = 0; i < biome.Land.Craters * scale * scale && level.Land == "hills"; i++)
        {
            var a = rng.Next() * Tau;
            var d = Math.Sqrt(rng.Range(0.1, 1)) * 100 * scale;
            c.Craters.Add(new Pit { X = Math.Cos(a) * d, Z = Math.Sin(a) * d, R = rng.Range(8, 17) });
        }
        c.Pits = c.Craters;
        foreach (var p in c.Places) p.H = Math.Max(2, land.Route(c, p.X, p.Z));
        for (var pass = 0; pass < 200; pass++)
        {
            foreach (var (i, j) in links)
            {
                var a = c.Places[i];
                var b = c.Places[j];
                var over = Math.Abs(a.H - b.H) - 0.5 * Math.Max(4, Away(a, b) - a.R - b.R);
                if (over <= 0) continue;
                var s = Math.Sign(a.H - b.H) * over / 2;
                a.H -= s;
                b.H += s;
            }
        }

        var heights = new float[grid * grid];
        Array.Fill(heights, (float)Void);
        var trail = new float[grid * grid];
        var roof = cave ? new float[grid * grid] : null;
        var roads = links.Select(l =>
        {
            var a = c.Places[l.A];
            var b = c.Places[l.B];
            var len = Away(a, b);
            if (len == 0) len = 1;
            return new Road { A = a, B = b, L = len, Dx = (b.X - a.X) / len, Dz = (b.Z - a.Z) / len, Free = Math.Max(4, len - a.R - b.R) };
        }).ToArray();
        double bend = level.Land is "archipelago" or "ring" ? 7 : 13;
        var wide = Block * Cell * Math.Sqrt(2) / 2;
        // Квадраты земли не зависят друг от друга, поэтому их считают все ядра сразу. В браузере это делает одно.
        var blocks = (grid + Block - 1) / Block;
        System.Threading.Tasks.Parallel.For(0, blocks * blocks, at =>
        {
            var bj = at / blocks * Block;
            var bi = at % blocks * Block;
            var mx = (bi + Block / 2) * Cell - half;
            var mz = (bj + Block / 2) * Cell - half;
            var own = new Ctx { Rng = rng, Noise = noise, Biome = biome, Scale = scale, Half = half, Tall = tall, Peak = c.Peak, Places = c.Places, Craters = c.Craters };
            own.Close = c.Places.Where(p => Fast(mx - p.X, mz - p.Z) < p.R + 75 + wide).ToList();
            own.Pits = c.Craters.Where(p => Fast(mx - p.X, mz - p.Z) < p.R * 1.5 + wide).ToList();
            var ways = roads.Where(r =>
            {
                var t = Clamp((mx - r.A.X) * r.Dx + (mz - r.A.Z) * r.Dz, 0, r.L);
                return Fast(mx - r.A.X - r.Dx * t, mz - r.A.Z - r.Dz * t) < Pull + wide + bend;
            }).ToArray();
            for (var j = bj; j < Math.Min(grid, bj + Block); j++)
            {
                for (var i = bi; i < Math.Min(grid, bi + Block); i++)
                {
                    var x = i * Cell - half;
                    var z = j * Cell - half;
                    var rim = Pull;
                    foreach (var p in own.Close) rim = Math.Min(rim, Fast(x - p.X, z - p.Z) - p.R);
                    var loose = Clamp01(rim / 14) * bend;
                    var qx = x + noise.Fbm(x * 0.03 + 9, z * 0.03, 2) * loose;
                    var qz = z + noise.Fbm(x * 0.03, z * 0.03 + 20, 2) * loose;
                    double near = Pull, sum = 0, mass = 0;
                    foreach (ref readonly var r in ways.AsSpan())
                    {
                        var t = Clamp((qx - r.A.X) * r.Dx + (qz - r.A.Z) * r.Dz, 0, r.L);
                        var dd = Fast(qx - r.A.X - r.Dx * t, qz - r.A.Z - r.Dz * t);
                        if (dd >= Pull) continue;
                        near = Math.Min(near, dd);
                        var q = 1 - dd / Pull;
                        var w = 1 / (dd * dd * dd + 0.5) * (q * q);
                        sum += w * Lerp(r.A.H, r.B.H, Clamp01((t - r.A.R) / r.Free));
                        mass += w;
                    }
                    var road = mass > 0 ? sum / mass : 0;
                    var d = Math.Min(near, rim + land.Road);
                    var h = land.Base(own, x, z, d, road);
                    h = Lerp(h, road, 1 - Smooth(land.Road, land.Road + land.Bank, near));
                    foreach (var p in own.Close)
                    {
                        var w = 1 - Smooth(p.R, p.R + land.Apron, Fast(x - p.X, z - p.Z));
                        if (w > 0) h = Lerp(h, p.H + noise.At(x * 0.12, z * 0.12) * 0.18, w);
                    }
                    var k = j * grid + i;
                    heights[k] = (float)h;
                    if (roof != null)
                    {
                        var floor = road;
                        var high = Tunnel;
                        foreach (var p in own.Close)
                        {
                            var s = Fast(x - p.X, z - p.Z);
                            floor = Lerp(floor, p.H, 1 - Smooth(p.R, p.R + land.Apron, s));
                            high = Math.Max(high, Lerp(Vault(p), Tunnel, Smooth(p.R * 0.55, p.R + 9, s)));
                        }
                        var spike = Math.Max(0, noise.At(x * 0.21, z * 0.21) - 0.3) * 0.45;
                        roof[k] = (float)(floor + high * (1 - spike) + noise.Fbm(x * 0.07 + 60, z * 0.07, 3) * 2.4 - Math.Max(0, d - land.Road) * 0.35);
                    }
                    trail[k] = (float)(1 - Smooth(land.Road * 0.45, land.Road * 0.85, near));
                }
            }
        });
        return new Ground(heights, roof, trail, c.Places, links);
    }
}
