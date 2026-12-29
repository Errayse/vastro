using System;
using System.Collections.Generic;
using System.Linq;
using static Vastro.U;

namespace Vastro;

/// Препятствие: цилиндр или повёрнутый ящик.
public sealed class Collider
{
    public bool Box;
    public double X, Z, R, Hx, Hz, C = 1, S, Y0, Y1;
}
public readonly record struct Prop(string Model, double X, double Y, double Z, double Yaw, double S);
public readonly record struct Islet(double X, double Y, double Z, double R, int Seed);
public readonly record struct Pad(double X, double Y, double Z, double Vx, double Vy, double Vz);
public sealed record Poi(int Id, string Kind, double X, double Y, double Z, double Yaw, string? Quest, bool High);
public readonly record struct Vent(double X, double Y, double Z, double Shift);
public readonly record struct Zone(double X, double Z, double R);
public readonly record struct RayHit(double T, double Nx, double Ny, double Nz);

/// Остров целиком: перенос src/game/world/world.ts. С тем же номером он выходит таким же, как в текущей игре.
public sealed class World
{
    public const double AbyssY = -26;
    private const int Attempts = 12;
    private const double Bucket = 10, Rise = 24, Fall = Rise * 1.18, VentPeriod = 9;

    public readonly uint Seed;
    public readonly int Stage;
    public readonly Level Level;
    public readonly Biome Biome;
    public readonly int Grid;
    public readonly double Half, Scale;
    public float[] Heights = [], Footing = [], Trail = [];
    public float[]? Roof;
    public List<Collider> Colliders = [];
    public List<Prop> Props = [];
    public List<Islet> Islets = [];
    public List<Pad> Pads = [];
    public List<Poi> Pois = [];
    public List<Vent> Vents = [];
    public List<Zone> Clearings = [];
    public double TideY, TramYaw;
    public V3 Spawn, Arena;
    public Flow Walk = null!;
    public int Attempt;
    public List<string> Faults = [];
    public readonly uint Sum;
    private readonly Dictionary<int, List<Collider>> buckets = [];
    private static readonly List<Collider> None = [];
    private Noise noise = null!;
    private List<Place> places = [];
    private List<(int A, int B)> links = [];

    public World(uint seed, Level level)
    {
        Seed = seed;
        Stage = level.Chapter;
        Level = level;
        Biome = level.Look;
        Scale = Lands.ScaleOf(level);
        Grid = Lands.GridOf(level);
        Half = Lands.HalfOf(Grid);
        for (; ; Attempt++)
        {
            Build(new Rng(seed ^ (uint)(Stage * 7919 + 13) ^ unchecked((uint)Attempt * 0x9e3779b1)));
            Faults = Inspect();
            if (Faults.Count == 0 || Attempt >= Attempts - 1) break;
        }
        Sum = Checksum();
    }

    public string Rule => Level.Rule;

    private void Build(Rng rng)
    {
        Colliders = [];
        Props = [];
        Islets = [];
        Pads = [];
        Pois = [];
        Vents = [];
        Clearings = [];
        buckets.Clear();
        noise = new Noise((int)Math.Floor(rng.Next() * 2147483648.0));
        var ground = Lands.Lay(Level, Biome, rng, noise);
        Heights = ground.Heights;
        Roof = ground.Roof;
        Footing = Roof == null ? Heights : [.. Heights.Select((h, k) => (double)Roof[k] - h < 3 ? (float)Lands.Void : h)];
        Trail = ground.Trail;
        places = ground.Places;
        links = ground.Links;
        TideY = ShareBelow(0.34) + 0.5;
        var gate = places[0];
        var tram = places[1];
        var beacons = places.Skip(2).Where(p => p.K == "beacon").ToList();
        foreach (var p in new[] { gate, tram }.Concat(beacons)) Clearings.Add(new(p.X, p.Z, p.R * 0.9));

        Arena = new(gate.X, Height(gate.X, gate.Z), gate.Z);
        var a = Math.Atan2(tram.Z, tram.X);
        TramYaw = a;
        AddPoi("gate", gate.X, gate.Z, 0);
        foreach (var b in beacons)
        {
            AddPoi("beacon", b.X, b.Z, Math.Atan2(gate.X - b.X, gate.Z - b.Z));
            SolidAt("beacon", b.X, b.Z, 1);
        }
        AddPoi("tram", tram.X, tram.Z, a);
        var ty = Height(tram.X, tram.Z);
        var tx = tram.X + Math.Cos(a) * 6;
        var tz = tram.Z + Math.Sin(a) * 6;
        AddCollider(new Collider { Box = true, X = tx, Z = tz, Hx = 1.8, Hz = 5.8, C = Math.Cos(-a), S = Math.Sin(-a), Y0 = ty - 1, Y1 = ty + 4 });
        Props.Add(new("tram", tx, ty + 0.3, tz, -a, 1));
        Spawn = new(tram.X - Math.Cos(a) * 3, ty, tram.Z - Math.Sin(a) * 3);
        Walk = new Flow(Footing, Spawn.X, Spawn.Z);

        ScatterIslets(rng);
        ScatterPois(rng);
        FillGaps(rng);
        if (Level.Rule == "geysers") ScatterVents(rng);
        ScatterProps(rng);
        ScatterPads(rng);
    }

    private List<string> Inspect()
    {
        List<string> o = [];
        int Count(string k) => Pois.Count(p => p.Kind == k);
        foreach (var p in Pois) if (!p.High && double.IsInfinity(Walk.Far(p.X, p.Z))) o.Add($"не дойти: {p.Kind}");
        if (Count("beacon") != 3) o.Add("маяков не три");
        foreach (var (k, n) in Wanted()) if (Count(k) < n) o.Add($"не хватило места: {k}");
        if (Level.Rule == "geysers" && Vents.Count < Many(6)) o.Add("мало гейзеров");
        if (Roof == null && Pads.Count < Many(3)) o.Add("мало батутов");
        if (Level.Rule == "gaze" && Shelter() < 0.6) o.Add("негде прятаться от взгляда");
        if (Level.Rule == "tide")
        {
            int land = 0, wet = 0;
            for (var k = 0; k < Heights.Length; k++)
            {
                if (Heights[k] <= -4 || Rock(k)) continue;
                land++;
                if (Heights[k] < TideY) wet++;
            }
            if ((double)wet / land > 0.55) o.Add("прилив топит больше половины");
        }
        return o;
    }

    private double Shelter()
    {
        var step = 9 * Scale;
        int all = 0, safe = 0;
        for (var x = -Half; x < Half; x += step)
        {
            for (var z = -Half; z < Half; z += step)
            {
                if (double.IsInfinity(Walk.Far(x, z))) continue;
                all++;
                var y = Height(x, z);
                if (Colliders.Any(c => c.Y1 > y + 2.6 && Hypot(c.X - x, c.Z - z) < 18)) safe++;
            }
        }
        return safe / (double)Math.Max(1, all);
    }

    private uint Checksum()
    {
        var h = 0x811c9dc5;
        void Add(double v) => h = unchecked((h ^ (uint)(int)Round(v * 32)) * 0x01000193);
        foreach (var v in Heights) Add(v);
        if (Roof != null) foreach (var v in Roof) Add(v);
        foreach (var c in Colliders) { Add(c.X); Add(c.Z); Add(c.Y1); }
        foreach (var p in Pois) { Add(p.X); Add(p.Z); Add(p.Y); }
        foreach (var p in Pads) { Add(p.X); Add(p.Z); Add(p.Y); }
        foreach (var p in Vents) { Add(p.X); Add(p.Z); Add(p.Y); }
        return h;
    }

    public bool Firm(double x, double z, double r)
    {
        if (Height(x, z) < -1 || Room(x, z) < 3) return false;
        for (var i = 0; i < 8; i++)
        {
            var px = x + Math.Cos(i / 8.0 * Tau) * r;
            var pz = z + Math.Sin(i / 8.0 * Tau) * r;
            if (Height(px, pz) < -3 || Room(px, pz) < 3) return false;
        }
        return true;
    }

    /// Можно ли пройти по прямой.
    public bool Open(double ax, double az, double bx, double bz)
    {
        var d = Hypot(bx - ax, bz - az);
        var n = Math.Ceiling(d / Lands.Cell);
        var was = Height(ax, az);
        for (var i = 1; i <= n; i++)
        {
            var x = ax + (bx - ax) * i / n;
            var z = az + (bz - az) * i / n;
            var h = Height(x, z);
            if (h < -3 || (Roof != null && Room(x, z) < 2.4) || Math.Abs(h - was) > d / n * Lands.Climb * 1.15) return false;
            was = h;
        }
        return true;
    }

    private double ShareBelow(double share)
    {
        var land = Heights.Where((h, k) => h > -3 && !Rock(k)).ToArray();
        Array.Sort(land);
        return land.Length > 0 ? land[(int)Math.Floor(land.Length * share)] : 0;
    }

    public double Height(double x, double z) => Sample(Heights, x, z);
    public double Vault(double x, double z) => Roof != null ? Sample(Roof, x, z) : double.PositiveInfinity;
    public double Room(double x, double z) => Roof != null ? Sample(Roof, x, z) - Sample(Heights, x, z) : double.PositiveInfinity;
    public bool Rock(int k) => Roof != null && (double)Roof[k] - Heights[k] < 1;

    private double Sample(float[] H, double x, double z)
    {
        var fx = Clamp((x + Half) / Lands.Cell, 0, Grid - 1.001);
        var fz = Clamp((z + Half) / Lands.Cell, 0, Grid - 1.001);
        var i = (int)fx;
        var j = (int)fz;
        var u = fx - i;
        var v = fz - j;
        var k = j * Grid + i;
        double a = H[k + 1], b = H[k + Grid];
        if (u + v < 1)
        {
            double o = H[k];
            return o + (a - o) * u + (b - o) * v;
        }
        double e = H[k + Grid + 1];
        return e + (b - e) * (1 - u) + (a - e) * (1 - v);
    }

    public V3 Normal(double x, double z)
    {
        const double e = 0.9;
        var nx = Height(x - e, z) - Height(x + e, z);
        var nz = Height(x, z - e) - Height(x, z + e);
        var l = Hypot(nx, 2 * e, nz);
        return new(nx / l, 2 * e / l, nz / l);
    }

    private void AddPoi(string kind, double x, double z, double yaw, string? quest = null, double? high = null) =>
        Pois.Add(new(Pois.Count, kind, x, high ?? Height(x, z), z, yaw, quest, high != null));

    public void AddCollider(Collider c)
    {
        Colliders.Add(c);
        var r = c.Box ? Hypot(c.Hx, c.Hz) : c.R;
        for (var i = (int)Math.Floor((c.X - r - 2) / Bucket); i <= (int)Math.Floor((c.X + r + 2) / Bucket); i++)
        {
            for (var j = (int)Math.Floor((c.Z - r - 2) / Bucket); j <= (int)Math.Floor((c.Z + r + 2) / Bucket); j++)
            {
                var key = (i + 64) * 256 + j + 64;
                if (buckets.TryGetValue(key, out var b)) b.Add(c);
                else buckets[key] = [c];
            }
        }
    }
    public List<Collider> Near(double x, double z) =>
        buckets.TryGetValue(((int)Math.Floor(x / Bucket) + 64) * 256 + (int)Math.Floor(z / Bucket) + 64, out var b) ? b : None;

    private void SolidAt(string model, double x, double z, double s)
    {
        if (!Db.Game.Solid.TryGetValue(model, out var d)) return;
        var y = Height(x, z);
        AddCollider(new Collider { X = x, Z = z, R = d.R * s, Y0 = y - 3, Y1 = y + d.H * s });
    }
    private static double TopOf(string model, double none) => Db.Game.Solid.TryGetValue(model, out var d) ? d.H : none;

    private bool Free(double x, double z, double r, double shore = 8) => Firm(x, z, shore) && !Clearings.Exists(c => Hypot(c.X - x, c.Z - z) < c.R + r);
    private int Many(double n, double power = 1) => (int)Math.Max(n, Round(n * Math.Pow(Scale, power)));
    public bool OnTrail(double x, double z)
    {
        var i = (int)Round((x + Half) / Lands.Cell);
        var j = (int)Round((z + Half) / Lands.Cell);
        var k = j * Grid + i;
        return k >= 0 && k < Trail.Length && Trail[k] > 0.25;
    }

    private static double QuestRoom(string q) => q switch { "forge" => 8, "duel" => 12, "bells" => 9, _ => 5 };

    private List<(string, int)> Wanted()
    {
        List<(string, int)> w = [("cave", 1), ("quest", Math.Min(Db.Game.Placed.Length, Many(2, 1.2))), ("nest", Many(1, 1.25)), ("altar", Many(1, 0.8)), ("mailbox", 1), ("chest", Many(4, 0.8)), ("well", Many(2))];
        if (Roof != null) w.AddRange([("shrine", 1), ("font", 1)]);
        return w;
    }

    private void ScatterPois(Rng rng)
    {
        var kinds = Wanted().SelectMany(w => Enumerable.Repeat(w.Item1, w.Item2)).ToList();
        var others = Db.Game.Placed.Where(q => !Level.Events.Contains(q)).ToList();
        var errands = Level.Events.ToList();
        while (others.Count > 0)
        {
            var i = rng.Int(others.Count);
            errands.Add(others[i]);
            others.RemoveAt(i);
        }
        var rest = places.Where(p => p.K == "spot").ToList();
        var rocks = Islets.Where(o => o.R > 4.2 && !double.IsInfinity(Walk.Far(o.X, o.Z)) && o.Y - Height(o.X, o.Z) < 14).ToList();
        var high = Many(Level.Secrets ?? 1, 0.8) * Math.Sign(Level.Secrets ?? 1);
        var lone = 60 * Math.Pow(Scale, 0.4);
        foreach (var kind in kinds)
        {
            string? quest = null;
            if (kind == "quest" && errands.Count > 0)
            {
                quest = errands[0];
                errands.RemoveAt(0);
            }
            if (kind == "chest" && high > 0 && rocks.Count > 0)
            {
                high--;
                var i = rng.Int(rocks.Count);
                var o = rocks[i];
                rocks.RemoveAt(i);
                AddPoi(kind, o.X, o.Z, rng.Next() * Tau, null, o.Y);
                AddCollider(new Collider { X = o.X, Z = o.Z, R = 0.7, Y0 = o.Y - 0.5, Y1 = o.Y + 0.9 });
                continue;
            }
            var r = kind is "nest" or "cave" ? 9 : quest != null ? QuestRoom(quest) : 4;
            void Put(double x, double z)
            {
                if (kind == "cave")
                {
                    Clearings.Add(new(x, z, r));
                    Mouth(x, z, Math.Atan2(Spawn.X - x, Spawn.Z - z));
                    return;
                }
                AddPoi(kind, x, z, Math.Atan2(Arena.X - x, Arena.Z - z), quest);
                Clearings.Add(new(x, z, r));
                SolidAt(kind == "nest" ? "chest" : quest == "forge" ? "forge" : kind, x, z, 1);
            }
            bool Apart(double x, double z, double d) => quest == null || !Pois.Exists(p => p.Quest != null && Hypot(p.X - x, p.Z - z) < d);
            var at = rest.FindIndex(p => Apart(p.X, p.Z, lone));
            if (at >= 0)
            {
                var p = rest[at];
                rest.RemoveAt(at);
                Put(p.X, p.Z);
                continue;
            }
            for (var tries = 0; tries < 900; tries++)
            {
                var x = rng.Range(-Half, Half);
                var z = rng.Range(-Half, Half);
                if (double.IsInfinity(Walk.Far(x, z)) || Normal(x, z).Y < 0.93 || !Free(x, z, tries < 500 ? r + 5 : r + 1, 5)) continue;
                if (kind != "nest" && quest == null && OnTrail(x, z)) continue;
                if (tries < 600 && !Apart(x, z, lone)) continue;
                Put(x, z);
                break;
            }
        }
    }

    private void Mouth(double x, double z, double yaw)
    {
        AddPoi("cave", x, z, yaw);
        const double s = 0.85;
        var rx = Math.Cos(yaw);
        var rz = -Math.Sin(yaw);
        Props.Add(new("arch", x, Height(x, z) - 0.1, z, yaw, s));
        foreach (var side in new[] { -1, 1 })
        {
            var px = x + rx * 2.57 * s * side;
            var pz = z + rz * 2.57 * s * side;
            var y = Height(px, pz);
            AddCollider(new Collider { X = px, Z = pz, R = 1.05 * s, Y0 = y - 3, Y1 = y + 6.4 * s });
            var qx = x + rx * 4.6 * side - Math.Sin(yaw) * 1.2;
            var qz = z + rz * 4.6 * side - Math.Cos(yaw) * 1.2;
            Props.Add(new("rock_b", qx, Height(qx, qz) - 0.3, qz, yaw + side, 1.1));
            SolidAt("rock_b", qx, qz, 1.1);
        }
    }

    private sealed class Spot { public double X, Z, D; }
    private void FillGaps(Rng rng)
    {
        List<Spot> good = [];
        for (var x = -Half + 4; x < Half; x += 8)
        {
            for (var z = -Half + 4; z < Half; z += 8)
            {
                if (double.IsInfinity(Walk.Far(x, z)) || Normal(x, z).Y <= 0.9 || OnTrail(x, z) || !Free(x, z, 7, 5)) continue;
                var d = double.PositiveInfinity;
                foreach (var p in Pois) d = Math.Min(d, Hypot(p.X - x, p.Z - z));
                good.Add(new Spot { X = x, Z = z, D = d });
            }
        }
        List<string> bag = [];
        Dictionary<string, int> left = new() { ["nest"] = Many(1), ["altar"] = 1, ["chest"] = Many(3, 0.8), ["well"] = Many(2) };
        for (var n = 0; n < 80; n++)
        {
            Spot? best = null;
            foreach (var s in good) if (s.D > (best?.D ?? 36)) best = s;
            if (best == null) break;
            if (bag.Count == 0) bag.AddRange(["stash", "chest", "stash", "well", "stash", "nest", "stash", "chest", "altar", "stash"]);
            var i = rng.Int(bag.Count);
            var kind = bag[i];
            bag.RemoveAt(i);
            if (left.TryGetValue(kind, out var more))
            {
                if (more == 0) kind = "stash";
                else left[kind] = more - 1;
            }
            Site(rng, kind, best.X, best.Z);
            foreach (var s in good) s.D = Math.Min(s.D, Hypot(s.X - best.X, s.Z - best.Z));
        }
    }

    private void Site(Rng rng, string kind, double x, double z)
    {
        AddPoi(kind, x, z, rng.Next() * Tau);
        Clearings.Add(new(x, z, kind == "nest" ? 9 : 5.5));
        SolidAt(kind == "nest" ? "chest" : kind, x, z, 1);
        var props = Biome.Props;
        var marks = Biome.Landmarks;
        string Pick(string[] list) => list[rng.Int(list.Length)];
        var turn = rng.Next() * Tau;
        var ring = kind == "nest" ? 11 : rng.Range(6.5, 8.5);
        var plan = rng.Int(3);
        void Put(string model, double a, double r, double s)
        {
            var px = x + Math.Cos(a) * r;
            var pz = z + Math.Sin(a) * r;
            var top = TopOf(model, 7) * s;
            if (model == "arch" || OnTrail(px, pz) || !Firm(px, pz, 2) || Math.Abs(Height(px, pz) - Height(x, z)) > 3 || Room(px, pz) < top + 1) return;
            Props.Add(new(model, px, Height(px, pz) - 0.12 * s, pz, Math.PI / 2 - a, s));
            SolidAt(model, px, pz, s);
        }
        var n = plan == 1 ? 7 : 5;
        // Порядок вызовов случайных чисел важен: сначала собирается список, потом из него выбирают.
        string[] stones = ["pillar", "rock_b", "statue", Pick(props)];
        var stone = Pick(stones);
        for (var i = 0; i < n; i++)
        {
            var a = turn + (double)i / n * Tau;
            if (plan == 0)
            {
                var m = i > 0 ? Pick(["pillar", "pillar", "rock_a"]) : "statue";
                Put(m, a, ring, rng.Range(0.8, 1.25));
            }
            else if (plan == 1) Put(stone, a, ring, rng.Range(0.65, 0.95));
            else
            {
                var m = i > 0 ? Pick(props) : Pick(marks);
                Put(m, a, ring + (i > 0 ? 0 : 1.5), i > 0 ? rng.Range(0.6, 1.1) : rng.Range(1, 1.4));
            }
        }
        Put("lamp", turn + 0.35, ring - 2, 0.9);
    }

    private void ScatterVents(Rng rng)
    {
        for (int n = 0, tries = 0; n < Many(16, 1.5) && tries < 4000; tries++)
        {
            var x = rng.Range(-Half, Half);
            var z = rng.Range(-Half, Half);
            var near = Pois.Exists(p => p.Kind == "beacon" && Hypot(p.X - x, p.Z - z) < 13);
            if (double.IsInfinity(Walk.Far(x, z)) || !Firm(x, z, 5) || Normal(x, z).Y < 0.96) continue;
            if (!near && !Free(x, z, 2.5, 5)) continue;
            if (Pois.Exists(p => Hypot(p.X - x, p.Z - z) < 5) || Vents.Exists(v => Hypot(v.X - x, v.Z - z) < 16)) continue;
            Vents.Add(new(x, Height(x, z), z, rng.Next() * VentPeriod));
            Clearings.Add(new(x, z, 2));
            n++;
        }
    }

    private void ScatterIslets(Rng rng)
    {
        var keep = places.Where(p => p.K != "spot").ToList();
        var most = Roof != null ? 12000 : 2000;
        for (int n = 0, tries = 0; n < Many(15, 1.5) && tries < most; tries++)
        {
            var a = rng.Next() * Tau;
            var d = Math.Sqrt(rng.Next()) * 112 * Scale;
            var x = Math.Cos(a) * d;
            var z = Math.Sin(a) * d;
            var r = rng.Range(3.2, 6.4);
            var ground = Height(x, z) < -4 ? Arena.Y - 9 : Height(x, z);
            var y = ground + rng.Range(9, 19);
            if (Vault(x, z) < y + 4.5 || Room(x, z) < 9) continue;
            if (Islets.Exists(o => Hypot(o.X - x, o.Z - z) < o.R + r + 7)) continue;
            if (keep.Exists(p => Hypot(p.X - x, p.Z - z) < r + (p.K == "gate" ? 20 : 8))) continue;
            var clear = true;
            for (var i = 0; i < 8 && clear; i++) clear = Height(x + Math.Cos(i / 8.0 * Tau) * r, z + Math.Sin(i / 8.0 * Tau) * r) < y - r * 0.6 - 3;
            if (!clear) continue;
            Islets.Add(new(x, y, z, r, (int)Math.Floor(rng.Next() * 1e6)));
            AddCollider(new Collider { X = x, Z = z, R = r * 0.97, Y0 = y - r * 0.55, Y1 = y });
            n++;
        }
    }

    /// Точки не ближе `gap` друг к другу.
    private sealed class Spread(double gap)
    {
        private readonly Dictionary<int, List<(double X, double Z)>> cells = [];
        public bool Add(double x, double z)
        {
            var i = (int)Math.Floor(x / gap);
            var j = (int)Math.Floor(z / gap);
            for (var a = i - 1; a <= i + 1; a++)
                for (var b = j - 1; b <= j + 1; b++)
                    if (cells.TryGetValue(a * 4096 + b, out var l) && l.Exists(o => Hypot(o.X - x, o.Z - z) < gap)) return false;
            var key = i * 4096 + j;
            if (cells.TryGetValue(key, out var cell)) cell.Add((x, z));
            else cells[key] = [(x, z)];
            return true;
        }
    }

    private void ArchLegs(double x, double z, double yaw, double s)
    {
        foreach (var side in new[] { -1, 1 })
        {
            var ax = x + Math.Cos(yaw) * 2.57 * s * side;
            var az = z - Math.Sin(yaw) * 2.57 * s * side;
            var y = Height(ax, az);
            AddCollider(new Collider { X = ax, Z = az, R = 1.05 * s, Y0 = y - 3, Y1 = y + 6.4 * s });
        }
    }

    private void ScatterProps(Rng rng)
    {
        var wood = Level.Land == "forest";
        void Place(string[] list, int count, double minGap, double s0, double s1, bool tree = false)
        {
            var own = new Spread(minGap);
            for (int n = 0, tries = 0; n < count && tries < count * 30; tries++)
            {
                var x = rng.Range(-Half, Half);
                var z = rng.Range(-Half, Half);
                if (OnTrail(x, z) || !Free(x, z, tree ? 1.5 : 2.5, tree ? 3 : 6) || Normal(x, z).Y < 0.8) continue;
                if (tree && !wood && noise.Fbm(x * 0.03 + 50, z * 0.03, 2) < -0.06) continue;
                if (!own.Add(x, z)) continue;
                var model = list[rng.Int(list.Length)];
                var s = rng.Range(s0, s1);
                if (Roof != null && Room(x, z) < TopOf(model, 8) * s + 1) continue;
                var p = new Prop(model, x, Height(x, z) - 0.15 * s, z, rng.Next() * Tau, s);
                Props.Add(p);
                if (model == "arch") ArchLegs(x, z, p.Yaw, s);
                else SolidAt(model, x, z, s);
                n++;
            }
        }
        Place(Biome.Landmarks, Many(11, 1.6), 26, 0.95, 1.6);
        var many = Level.Trees switch { "few" => 0.55, "many" => 1.25, _ => 1 };
        Place(Biome.Trees, (int)Round(Lands.TreesOf(Level.Land) * many * Math.Pow(Scale, 1.9)), wood ? 4.6 : 5, wood ? 0.95 : 0.75, wood ? 1.7 : 1.45, true);
        Place(Biome.Props, Many(62, 1.7), 11, 0.8, 1.7);
        LightRoads();
        foreach (var p in Pois.ToArray())
        {
            if (p.Kind != "beacon" && p.Kind != "gate") continue;
            var gate = p.Kind == "gate";
            var n = gate ? 8 : 4;
            var r = gate ? Lands.ArenaR - 1 : 12.5;
            for (var i = 0; i < n; i++)
            {
                var a = (double)i / n * Tau + 0.3;
                var x = p.X + Math.Cos(a) * r;
                var z = p.Z + Math.Sin(a) * r;
                var model = i % 2 == 0 && gate ? "pillar" : "lamp";
                var s = model == "pillar" ? 1.3 : 1;
                Props.Add(new(model, x, Height(x, z) - 0.05, z, Math.PI / 2 - a, s));
                SolidAt(model, x, z, s);
            }
        }
    }

    private void LightRoads()
    {
        List<(double X, double Z)> lamps = [];
        foreach (var (i, j) in links)
        {
            var a = places[i];
            var b = places[j];
            var flow = new Flow(Footing, b.X, b.Z, Hypot(a.X - b.X, a.Z - b.Z) * 1.7 + 30);
            (double X, double Z)? at = (a.X, a.Z);
            for (var k = 0; k < 60 && at != null && lamps.Count < Many(44, 1.2); k++)
            {
                var p = at.Value;
                if (flow.Next(this, p.X, p.Z) is not { } q) break;
                var l = Hypot(q.X - p.X, q.Z - p.Z);
                if (l == 0) l = 1;
                var side = k % 2 == 1 ? 1 : -1;
                var x = p.X - (q.Z - p.Z) / l * 2.6 * side;
                var z = p.Z + (q.X - p.X) / l * 2.6 * side;
                at = q;
                if (!Firm(x, z, 1.2) || !Free(x, z, 0.5, 1) || lamps.Exists(o => Hypot(o.X - x, o.Z - z) < 20)) continue;
                lamps.Add((x, z));
                Props.Add(new("lamp", x, Height(x, z) - 0.1, z, Math.Atan2(q.X - x, q.Z - z), 0.9));
                SolidAt("lamp", x, z, 0.9);
            }
        }
    }

    private void ScatterPads(Rng rng)
    {
        for (int n = 0, tries = 0; n < Many(9, 1.5) && tries < 4000; tries++)
        {
            var x = rng.Range(-Half, Half);
            var z = rng.Range(-Half, Half);
            if (double.IsInfinity(Walk.Far(x, z)) || !Free(x, z, 3, 4) || Normal(x, z).Y < 0.95) continue;
            if (Pads.Exists(p => Hypot(p.X - x, p.Z - z) < 24)) continue;
            if (AimPad(rng, x, z, tries < 2600 ? 12 : 0) is not { } pad) continue;
            Pads.Add(pad);
            Clearings.Add(new(x, z, 2));
            n++;
        }
    }

    private Pad? AimPad(Rng rng, double x, double z, double gain)
    {
        var y = Height(x, z);
        for (var i = 0; i < 10; i++)
        {
            var a = rng.Next() * Tau;
            var d = rng.Range(22, Math.Min(70, 30 + 14 * Scale));
            var tx = x + Math.Cos(a) * d;
            var tz = z + Math.Sin(a) * d;
            var up = Height(tx, tz) - y;
            if (up < -20 || up > 32 || !Firm(tx, tz, 4) || Normal(tx, tz).Y < 0.85) continue;
            if (Clearings.Exists(c => Hypot(c.X - tx, c.Z - tz) < 3)) continue;
            if (gain != 0 && Open(x, z, tx, tz)) continue;
            var vy = Math.Max(25, Math.Max(d * 0.58, Math.Sqrt(2 * Rise * (up + 5))));
            var top = vy * vy / (2 * Rise);
            var time = vy / Rise + Math.Sqrt(2 * (top - up) / Fall);
            var v = d / time;
            if (v > 22) continue;
            var clear = true;
            for (var k = 1; k < 24 && clear; k++)
            {
                var t = time * k / 24;
                var rise = vy / Rise;
                var h = y + (t < rise ? vy * t - Rise * t * t / 2 : top - Fall * ((t - rise) * (t - rise)) / 2);
                var px = x + Math.Cos(a) * v * t;
                var pz = z + Math.Sin(a) * v * t;
                clear = Vault(px, pz) > h + 2.2 && Height(px, pz) < h + (k > 19 ? 1 : -1.5)
                    && !Islets.Exists(o => Hypot(o.X - px, o.Z - pz) < o.R + 0.5 && Math.Abs(o.Y - o.R * 0.3 - h) < o.R * 0.5 + 2);
            }
            if (clear) return new Pad(x, y, z, Math.Cos(a) * v, vy, Math.Sin(a) * v);
        }
        return null;
    }

    public bool IsClear(double x, double z)
    {
        foreach (var c in Clearings) if (Fast(c.X - x, c.Z - z) < c.R) return true;
        return false;
    }

    /// Самая высокая опора под телом, на которую можно ступить.
    public double GroundAt(double x, double z, double y, double step)
    {
        var g = Height(x, z);
        foreach (var c in Near(x, z)) if (c.Y1 <= y + step && c.Y1 > g && Inside(c, x, z, 0.12)) g = c.Y1;
        return g;
    }

    /// Выталкивает стоячее тело из препятствий.
    public bool Resolve(ref V3 p, double r, double h, double step)
    {
        var hit = false;
        foreach (var c in Near(p.X, p.Z))
        {
            if (p.Y + h <= c.Y0 || p.Y + step >= c.Y1) continue;
            var dx = p.X - c.X;
            var dz = p.Z - c.Z;
            if (!c.Box)
            {
                var d = Fast(dx, dz);
                var min = c.R + r;
                if (d >= min) continue;
                var k = d > 1e-4 ? min / d : 0;
                p.X = c.X + (k != 0 ? dx * k : min);
                p.Z = c.Z + (k != 0 ? dz * k : 0);
                hit = true;
                continue;
            }
            var lx = dx * c.C - dz * c.S;
            var lz = dx * c.S + dz * c.C;
            var px = c.Hx + r - Math.Abs(lx);
            var pz = c.Hz + r - Math.Abs(lz);
            if (px <= 0 || pz <= 0) continue;
            var ox = px < pz ? lx + (lx < 0 ? -1 : 1) * px : lx;
            var oz = px < pz ? lz : lz + (lz < 0 ? -1 : 1) * pz;
            p.X = c.X + ox * c.C + oz * c.S;
            p.Z = c.Z - ox * c.S + oz * c.C;
            hit = true;
        }
        return hit;
    }

    public double Ceiling(double x, double z, double y)
    {
        var top = Vault(x, z);
        foreach (var c in Near(x, z)) if (c.Y0 > y + 0.5 && c.Y0 < top && Inside(c, x, z, 0)) top = c.Y0;
        return top;
    }

    private bool Buried(double x, double y, double z) => y < Height(x, z) || (Roof != null && y > Vault(x, z));

    public RayHit? Raycast(V3 o, V3 d, double max)
    {
        RayHit? best = null;
        double t = 0, prev = 0;
        while (t < max)
        {
            t = Math.Min(max, t + 0.9 + t * 0.012);
            var x = o.X + d.X * t;
            var z = o.Z + d.Z * t;
            if (Math.Abs(x) > Half || Math.Abs(z) > Half)
            {
                if (x * d.X > 0 && Math.Abs(x) > Half) break;
                if (z * d.Z > 0 && Math.Abs(z) > Half) break;
                prev = t;
                continue;
            }
            if (Buried(x, o.Y + d.Y * t, z))
            {
                double a = prev, b = t;
                for (var i = 0; i < 7; i++)
                {
                    var m = (a + b) / 2;
                    if (Buried(o.X + d.X * m, o.Y + d.Y * m, o.Z + d.Z * m)) b = m;
                    else a = m;
                }
                var n = Normal(o.X + d.X * b, o.Z + d.Z * b);
                best = new(b, n.X, n.Y, n.Z);
                max = b;
                break;
            }
            prev = t;
        }
        int ci = (int)Math.Floor(o.X / Bucket), cj = (int)Math.Floor(o.Z / Bucket);
        int si = d.X > 0 ? 1 : -1, sj = d.Z > 0 ? 1 : -1;
        var di = Math.Abs(d.X) > 1e-9 ? Bucket / Math.Abs(d.X) : double.PositiveInfinity;
        var dj = Math.Abs(d.Z) > 1e-9 ? Bucket / Math.Abs(d.Z) : double.PositiveInfinity;
        var ti = double.IsInfinity(di) ? di : ((si > 0 ? ci + 1 : ci) * Bucket - o.X) / d.X;
        var tj = double.IsInfinity(dj) ? dj : ((sj > 0 ? cj + 1 : cj) * Bucket - o.Z) / d.Z;
        for (double enter = 0; enter <= max && Math.Abs(ci) < 64 && Math.Abs(cj) < 64;)
        {
            if (buckets.TryGetValue((ci + 64) * 256 + cj + 64, out var list))
            {
                foreach (var c in list)
                {
                    var h = c.Box ? RayBox(o, d, c) : RayCylinder(o, d, c);
                    if (h is { } hit && hit.T < max && hit.T > 0)
                    {
                        best = hit;
                        max = hit.T;
                    }
                }
            }
            if (ti < tj) { enter = ti; ti += di; ci += si; }
            else { enter = tj; tj += dj; cj += sj; }
        }
        return best;
    }

    public bool Clear(V3 a, V3 b)
    {
        var d = b - a;
        var l = d.Len;
        return l < 0.5 || Raycast(a, d * (1 / l), l - 0.3) == null;
    }

    private static bool Inside(Collider c, double x, double z, double pad)
    {
        var dx = x - c.X;
        var dz = z - c.Z;
        if (!c.Box) return dx * dx + dz * dz < (c.R + pad) * (c.R + pad);
        return Math.Abs(dx * c.C - dz * c.S) < c.Hx + pad && Math.Abs(dx * c.S + dz * c.C) < c.Hz + pad;
    }

    private static RayHit? RayCylinder(V3 o, V3 d, Collider c)
    {
        var ox = o.X - c.X;
        var oz = o.Z - c.Z;
        var a = d.X * d.X + d.Z * d.Z;
        var b = ox * d.X + oz * d.Z;
        var q = ox * ox + oz * oz - c.R * c.R;
        if (a > 1e-7)
        {
            var disc = b * b - a * q;
            if (disc < 0) return null;
            var t = (-b - Math.Sqrt(disc)) / a;
            var y = o.Y + d.Y * t;
            if (t > 0 && y >= c.Y0 && y <= c.Y1) return new(t, (ox + d.X * t) / c.R, 0, (oz + d.Z * t) / c.R);
        }
        if (Math.Abs(d.Y) > 1e-6)
        {
            var t = ((d.Y < 0 ? c.Y1 : c.Y0) - o.Y) / d.Y;
            var hx = ox + d.X * t;
            var hz = oz + d.Z * t;
            if (t > 0 && hx * hx + hz * hz <= c.R * c.R) return new(t, 0, d.Y < 0 ? 1 : -1, 0);
        }
        return null;
    }

    private static RayHit? RayBox(V3 o, V3 d, Collider b)
    {
        var dx = o.X - b.X;
        var dz = o.Z - b.Z;
        Span<double> lo = [dx * b.C - dz * b.S, o.Y - (b.Y0 + b.Y1) / 2, dx * b.S + dz * b.C];
        Span<double> ld = [d.X * b.C - d.Z * b.S, d.Y, d.X * b.S + d.Z * b.C];
        Span<double> he = [b.Hx, (b.Y1 - b.Y0) / 2, b.Hz];
        double t0 = 0, t1 = double.PositiveInfinity;
        var axis = -1;
        for (var i = 0; i < 3; i++)
        {
            if (Math.Abs(ld[i]) < 1e-7)
            {
                if (Math.Abs(lo[i]) > he[i]) return null;
                continue;
            }
            var a = (-he[i] - lo[i]) / ld[i];
            var c = (he[i] - lo[i]) / ld[i];
            if (a > c) (a, c) = (c, a);
            if (a > t0) (t0, axis) = (a, i);
            t1 = Math.Min(t1, c);
            if (t0 > t1) return null;
        }
        if (axis < 0) return null;
        Span<double> n = [0, 0, 0];
        n[axis] = -Math.Sign(ld[axis]);
        return new(t0, n[0] * b.C + n[2] * b.S, n[1], -n[0] * b.S + n[2] * b.C);
    }
}
