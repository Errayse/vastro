using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Godot;
using static Vastro.U;

namespace Vastro;

public enum Quality { Low, Medium, High }

/// Всё неподвижное на острове: земля, трава, вещи, небо, свет. Перенос src/game/render/env.ts.
public partial class Env : Node3D
{
    public static readonly Vector3 SunDir = new Vector3(0.45f, 0.42f, -0.79f).Normalized();
    private const int Chunk = 32;
    private const double Tile = 56, Plot = 20;

    public readonly World World;
    private readonly Quality q;
    private readonly Biome b;
    private readonly ShaderMaterial ground, grass, flower, dome, water;
    private readonly MeshInstance3D domeMesh, cloudMesh, waterMesh;
    private readonly DirectionalLight3D sun;
    public readonly Godot.Environment Air;
    public readonly ShaderMaterial Grade;
    private readonly GpuParticles3D motes, petals;
    private readonly Vector4[] lit = new Vector4[3];
    private readonly List<(MeshInstance3D Beam, ShaderMaterial Mat, OmniLight3D Light)> beacons = [];
    public readonly Dictionary<int, MeshInstance3D> PoiMeshes = [];
    private MeshInstance3D gate = null!;
    private ShaderMaterial gateMat = null!;
    private float ignite, shownIgnite, shownGate = -1;
    private readonly Poi[] fires;

    // Трава растёт вокруг игрока. Её считают другие потоки, а память квадратов идёт по кругу.
    private sealed class Patch { public MultiMeshInstance3D Grass = null!, Bloom = null!, Stone = null!; public long Key = long.MinValue; public int Grown, Shown; }
    private sealed record Sown(Patch P, long Key, float[] Grass, int G, float[] Bloom, int B, float[] Stone, int S);
    private readonly List<Patch> free = [];
    private readonly Dictionary<long, Patch> patches = [];
    private readonly ConcurrentQueue<Sown> sown = new();
    private readonly BlockingCollection<(Patch P, long Key, int X, int Z)> orders = [];
    private int sowX = int.MinValue, sowZ;
    private readonly double reach;
    private readonly int perPlot;
    private readonly Noise patchNoise;

    public Env(World world, Quality quality)
    {
        World = world;
        q = quality;
        b = world.Biome;
        fires = world.Pois.Where(p => p.Kind == "beacon").ToArray();
        reach = q switch { Quality.Low => 34, Quality.Medium => 48, _ => 64 };
        perPlot = (int)(1500 * q switch { Quality.Low => 0.3, Quality.Medium => 0.65, _ => 1 });
        patchNoise = new Noise((int)(world.Seed ^ 5));

        var skyMat = new ShaderMaterial { Shader = Assets.Shade("skylight") };
        foreach (var (k, v) in new[] { ("top", b.SkyTop), ("mid", b.SkyMid), ("low", b.SkyLow), ("ground", b.HemiGround), ("star", b.Moon) }) skyMat.SetShaderParameter(k, Lin(v));
        skyMat.SetShaderParameter("sun", SunDir);
        Air = new Godot.Environment
        {
            BackgroundMode = Godot.Environment.BGMode.Sky,
            Sky = new Sky { SkyMaterial = skyMat, RadianceSize = Sky.RadianceSizeEnum.Size256, ProcessMode = Sky.ProcessModeEnum.Quality },
            AmbientLightSource = Godot.Environment.AmbientSource.Sky,
            AmbientLightEnergy = 1.5f,
            ReflectedLightSource = Godot.Environment.ReflectionSource.Sky,
            TonemapMode = Godot.Environment.ToneMapper.Agx,
            TonemapExposure = 1.6f,
            GlowEnabled = true,
            GlowIntensity = 0.7f,
            GlowBloom = 0.02f,
            GlowHdrThreshold = 0.95f,
            GlowBlendMode = Godot.Environment.GlowBlendModeEnum.Screen,
            FogEnabled = true,
            FogMode = Godot.Environment.FogModeEnum.Exponential,
            FogLightColor = Rgb(b.Fog), FogLightEnergy = 0.62f,
            FogDensity = (float)(b.FogDensity * 0.62),
            FogSunScatter = 0.12f,
            FogSkyAffect = 0,
            FogHeight = -4,
            FogHeightDensity = 0.03f,
            SsaoEnabled = q != Quality.Low,
            SsaoRadius = 1.6f,
            SsaoIntensity = 2.4f,
            SsilEnabled = q == Quality.High,
            SsilIntensity = 0.8f,
            SsrEnabled = q != Quality.Low,
            SsrMaxSteps = q == Quality.High ? 64 : 32,
            VolumetricFogEnabled = q != Quality.Low,
            VolumetricFogDensity = 0.008f,
            VolumetricFogAlbedo = Rgb(b.SkyLow),
            VolumetricFogEmission = Rgb(b.Fog),
            VolumetricFogEmissionEnergy = 0.02f,
            VolumetricFogAnisotropy = 0.55f,
            VolumetricFogLength = 90,
            VolumetricFogDetailSpread = 2,
            VolumetricFogAmbientInject = 0.04f,
            VolumetricFogSkyAffect = 0,
        };
        AddChild(new WorldEnvironment { Environment = Air });
        Grade = new ShaderMaterial { Shader = Assets.Shade("grade") };
        Grade.SetShaderParameter("low", Lin(b.Tint.Low));
        Grade.SetShaderParameter("high", Lin(b.Tint.High));
        var last = new CanvasLayer { Layer = 0 };
        var pane = new ColorRect { Material = Grade, MouseFilter = Control.MouseFilterEnum.Ignore };
        pane.SetAnchorsPreset(Control.LayoutPreset.FullRect);
        last.AddChild(pane);
        AddChild(last);
        sun = new DirectionalLight3D
        {
            LightColor = Rgb(b.Moon), LightEnergy = (float)b.MoonIntensity * 0.36f, LightAngularDistance = 1.2f, LightVolumetricFogEnergy = 1.6f,
            ShadowEnabled = q != Quality.Low, DirectionalShadowMaxDistance = q == Quality.High ? 150 : 90,
            DirectionalShadowMode = q == Quality.High ? DirectionalLight3D.ShadowMode.Parallel4Splits : DirectionalLight3D.ShadowMode.Parallel2Splits,
            DirectionalShadowBlendSplits = q == Quality.High, ShadowNormalBias = 1.4f, ShadowOpacity = 0.92f,
        };
        AddChild(sun);
        sun.LookAtFromPosition(SunDir * 10, Vector3.Zero, Vector3.Up);

        ground = new ShaderMaterial { Shader = Assets.Shade("terrain") };
        ground.SetShaderParameter("surf", Assets.Surf);
        foreach (var (k, v) in new[] { ("gA", b.GrassA), ("gB", b.GrassB), ("dirt", b.Dirt), ("rockA", b.Rock), ("rockB", b.RockHi), ("vein", b.Vein) }) ground.SetShaderParameter(k, Lin(v));
        ground.SetShaderParameter("spots", world.Clearings.Take(5).Select(s => new Vector3((float)s.X, (float)s.Z, (float)s.R)).ToArray());
        ground.SetShaderParameter("shore", world.Rule == "tide" ? (float)world.TideY : -999f);
        Assets.Lit.Add(ground);
        grass = new ShaderMaterial { Shader = Assets.Shade("grass") };
        foreach (var (k, v) in new[] { ("gA", b.GrassA), ("gB", b.GrassB), ("tip", b.Tip) }) grass.SetShaderParameter(k, Lin(v));
        grass.SetShaderParameter("reach", (float)reach);
        Assets.Lit.Add(grass);
        flower = new ShaderMaterial { Shader = Assets.Shade("flower") };
        flower.SetShaderParameter("reach", (float)reach);

        // Небо и облака рисуются раньше всего прозрачного, иначе они легли бы поверх воды.
        dome = new ShaderMaterial { Shader = Assets.Shade("skydome"), RenderPriority = -2 };
        foreach (var (k, v) in new[] { ("top", b.SkyTop), ("mid", b.SkyMid), ("low", b.SkyLow), ("fog_c", b.Fog), ("aur", b.Aurora) }) dome.SetShaderParameter(k, Lin(v));
        dome.SetShaderParameter("sun", SunDir);
        domeMesh = new MeshInstance3D { Mesh = new SphereMesh { Radius = 600, Height = 1200, RadialSegments = 32, Rings = 16 }, MaterialOverride = dome, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off, ExtraCullMargin = 9000 };
        AddChild(domeMesh);
        var clouds = new ShaderMaterial { Shader = Assets.Shade("clouds"), RenderPriority = -1 };
        clouds.SetShaderParameter("a", Lin(b.Fog));
        clouds.SetShaderParameter("b", Lin(b.SkyLow));
        cloudMesh = new MeshInstance3D { Mesh = new PlaneMesh { Size = new(1180, 1180) }, MaterialOverride = clouds, Position = new(0, (float)World.AbyssY, 0), CastShadow = GeometryInstance3D.ShadowCastingSetting.Off };
        AddChild(cloudMesh);

        var depth = Image.CreateEmpty(world.Grid, world.Grid, false, Image.Format.Rf);
        depth.SetData(world.Grid, world.Grid, false, Image.Format.Rf, System.Runtime.InteropServices.MemoryMarshal.AsBytes(world.Heights.AsSpan()).ToArray());
        water = new ShaderMaterial { Shader = Assets.Shade("water") };
        water.SetShaderParameter("ground", ImageTexture.CreateFromImage(depth));
        water.SetShaderParameter("mist", Assets.Mist);
        water.SetShaderParameter("half_size", (float)world.Half);
        water.SetShaderParameter("deep_c", Lin(b.SkyMid) * 0.55f);
        water.SetShaderParameter("shoal", Lin(b.Aurora));
        water.SetShaderParameter("sky_c", Lin(b.SkyLow));
        waterMesh = new MeshInstance3D { Mesh = new PlaneMesh { Size = Vector2.One * (float)(world.Half * 3) }, MaterialOverride = water, Visible = false, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off };
        AddChild(waterMesh);

        BuildTerrain();
        BuildIslets();
        BuildProps();
        BuildPois();
        BuildGrass();
        motes = Drift(q == Quality.Low ? 160 : 420, new Vector3(34, 12, 34), Lin(b.Mote), 0.045f, 9, true);
        petals = Drift(q == Quality.Low ? 40 : 110, new Vector3(26, 10, 26), Lin(b.Drift.Color), 0.07f, 11, false);
    }

    // ------------------------------------------------------------ земля

    private void BuildTerrain()
    {
        var grid = World.Grid;
        List<(int, int)> at = [];
        for (var cj = 0; cj < grid - 1; cj += Chunk) for (var ci = 0; ci < grid - 1; ci += Chunk) at.Add((ci, cj));
        var made = new Godot.Collections.Array?[at.Count];
        var lods = new Godot.Collections.Dictionary?[at.Count];
        Parallel.For(0, at.Count, i => (made[i], lods[i]) = Square(at[i].Item1, at[i].Item2));
        for (var i = 0; i < at.Count; i++)
        {
            if (made[i] == null) continue;
            var mesh = new ArrayMesh();
            mesh.AddSurfaceFromArrays(Mesh.PrimitiveType.Triangles, made[i], null, lods[i]);
            AddChild(new MeshInstance3D { Mesh = mesh, MaterialOverride = ground });
        }
    }

    /// Квадрат земли с тремя подробностями и юбкой, которая прячет щели между соседями.
    private (Godot.Collections.Array?, Godot.Collections.Dictionary?) Square(int ci, int cj)
    {
        var grid = World.Grid;
        var H = World.Heights;
        int ei = Math.Min(grid - 1, ci + Chunk), ej = Math.Min(grid - 1, cj + Chunk);
        int wi = ei - ci + 1, wj = ej - cj + 1;
        var any = false;
        var n = wi * wj;
        var hem = 2 * (wi + wj);
        var pos = new Vector3[n + hem];
        var nor = new Vector3[n + hem];
        var uv2 = new Vector2[n + hem];
        void Put(int k, int i, int j, float drop)
        {
            var g = j * grid + i;
            pos[k] = new((float)(i * Lands.Cell - World.Half), H[g] - drop, (float)(j * Lands.Cell - World.Half));
            var nx = H[i > 0 ? g - 1 : g] - H[i < grid - 1 ? g + 1 : g];
            var nz = H[j > 0 ? g - grid : g] - H[j < grid - 1 ? g + grid : g];
            nor[k] = new Vector3(nx, (float)(2 * Lands.Cell), nz).Normalized();
            uv2[k] = new(World.Trail[g], 0);
            if (drop == 0 && H[g] > -60) any = true;
        }
        for (var j = 0; j < wj; j++) for (var i = 0; i < wi; i++) Put(j * wi + i, ci + i, cj + j, 0);
        for (var i = 0; i < wi; i++) { Put(n + i, ci + i, cj, 5); Put(n + wi + i, ci + i, ej, 5); }
        for (var j = 0; j < wj; j++) { Put(n + 2 * wi + j, ci, cj + j, 5); Put(n + 2 * wi + wj + j, ei, cj + j, 5); }
        if (!any) return (null, null);
        bool Gone(int k) => pos[k].Y < -60;
        int[] Index(int step)
        {
            List<int> o = [];
            for (var j = 0; j < wj - 1; j += step)
            {
                for (var i = 0; i < wi - 1; i += step)
                {
                    int i1 = Math.Min(wi - 1, i + step), j1 = Math.Min(wj - 1, j + step);
                    int a = j * wi + i, c = j1 * wi + i, d = j * wi + i1, e = j1 * wi + i1;
                    if (Gone(a) && Gone(c) && Gone(d) && Gone(e)) continue;
                    o.AddRange([a, d, c, d, e, c]);
                }
            }
            void Hem(int a, int c, int d, int e)
            {
                if (!Gone(a) || !Gone(c)) o.AddRange([a, c, d, c, e, d, a, d, c, c, d, e]);
            }
            for (var i = 0; i < wi - 1; i += step)
            {
                var i1 = Math.Min(wi - 1, i + step);
                Hem(i, i1, n + i, n + i1);
                Hem((wj - 1) * wi + i, (wj - 1) * wi + i1, n + wi + i, n + wi + i1);
            }
            for (var j = 0; j < wj - 1; j += step)
            {
                var j1 = Math.Min(wj - 1, j + step);
                Hem(j * wi, j1 * wi, n + 2 * wi + j, n + 2 * wi + j1);
                Hem(j * wi + wi - 1, j1 * wi + wi - 1, n + 2 * wi + wj + j, n + 2 * wi + wj + j1);
            }
            return [.. o];
        }
        var full = Index(1);
        if (full.Length == 0) return (null, null);
        var a0 = new Godot.Collections.Array();
        a0.Resize((int)Mesh.ArrayType.Max);
        a0[(int)Mesh.ArrayType.Vertex] = pos;
        a0[(int)Mesh.ArrayType.Normal] = nor;
        a0[(int)Mesh.ArrayType.TexUV2] = uv2;
        a0[(int)Mesh.ArrayType.Index] = full;
        // Почти пустой квадрат у обрыва не упростить: движок не берёт подробность, которая не меньше прежней.
        int[] half = Index(2), quarter = Index(4);
        var lods = new Godot.Collections.Dictionary();
        if (half.Length > 0 && half.Length < full.Length) lods[0.11f] = half;
        if (quarter.Length > 0 && quarter.Length < (half.Length > 0 ? Math.Min(half.Length, full.Length) : full.Length)) lods[0.26f] = quarter;
        return (a0, lods);
    }

    private void BuildIslets()
    {
        var made = new (List<Vector3>, List<Vector3>, int[])[World.Islets.Count];
        Parallel.For(0, made.Length, i => made[i] = IsletMesh(World.Islets[i]));
        foreach (var (p, n, idx) in made) AddChild(new MeshInstance3D { Mesh = Flora.Build(p, n, null, null, idx), MaterialOverride = ground });
    }

    /// Парящая скала: сверху ровная, снизу рваная.
    private static (List<Vector3>, List<Vector3>, int[]) IsletMesh(Islet o)
    {
        const int Seg = 44, Rows = 20;
        var noise = new Noise(o.Seed);
        List<Vector3> p = [];
        for (var row = 0; row <= Rows; row++)
        {
            for (var s = 0; s < Seg; s++)
            {
                var a = s / (double)Seg * Tau;
                double ax = Math.Cos(a), az = Math.Sin(a);
                var low = row / (double)Rows;
                var r = Lerp(o.R, o.R * 0.1, low);
                var rim = 1 + noise.Fbm(ax * 2 + o.R * 0.23, az * 2, 3) * 0.12;
                var shelf = Math.Sin(low * 21 + noise.At(ax * 1.5, az * 1.5) * 4) * 0.07;
                var rib = (1 - Math.Abs(noise.At(ax * 3.1 + 7, az * 3.1 + low))) * 0.3 + noise.Fbm(ax * 4 + low * 3, az * 4 - low * 2, 3) * 0.35;
                var k = row == 0 ? rim : rim * (1 + 0.25 * Math.Sin(low * Math.PI) + (shelf + rib - 0.12) * Math.Min(1, low * 5));
                var hang = low * low * (noise.Fbm(ax * 5 + 3, az * 5, 2) * 1.1 + 0.25) * o.R;
                p.Add(new((float)(o.X + ax * r * k), (float)(o.Y - low * o.R * 1.3 - hang), (float)(o.Z + az * r * k)));
            }
        }
        var top = p.Count;
        for (var s = 0; s < Seg; s++) p.Add(p[s]);
        p.Add(new((float)o.X, (float)o.Y, (float)o.Z));
        p.Add(new((float)o.X, (float)(o.Y - o.R * 1.5), (float)o.Z));
        List<int> idx = [];
        for (var row = 0; row < Rows; row++)
        {
            for (var s = 0; s < Seg; s++)
            {
                int a = row * Seg + s, c = row * Seg + (s + 1) % Seg, d = a + Seg, e = c + Seg;
                idx.AddRange([a, d, c, c, d, e]);
            }
        }
        for (var s = 0; s < Seg; s++)
        {
            idx.AddRange([p.Count - 2, top + s, top + (s + 1) % Seg]);
            idx.AddRange([p.Count - 1, Rows * Seg + (s + 1) % Seg, Rows * Seg + s]);
        }
        var n = new Vector3[p.Count];
        for (var i = 0; i < idx.Count; i += 3)
        {
            var f = (p[idx[i + 2]] - p[idx[i]]).Cross(p[idx[i + 1]] - p[idx[i]]);
            for (var k = 0; k < 3; k++) n[idx[i + k]] += f;
        }
        for (var i = 0; i < n.Length; i++) n[i] = n[i].Normalized();
        return (p, [.. n], [.. idx]);
    }

    // ------------------------------------------------------------ вещи и свет

    private static Transform3D At(double x, double y, double z, double yaw, double s) =>
        new(new Basis(Vector3.Up, (float)yaw).Scaled(Vector3.One * (float)s), new((float)x, (float)y, (float)z));

    private void BuildProps()
    {
        var looks = new Dictionary<string, ShaderMaterial>();
        foreach (var g in World.Props.GroupBy(p => (p.Model, X: (int)Math.Floor(p.X / Tile), Z: (int)Math.Floor(p.Z / Tile))))
        {
            var list = g.ToList();
            var name = g.Key.Model;
            if (!looks.TryGetValue(name, out var mat)) looks[name] = mat = Assets.Prop(name, b);
            var mm = new MultiMesh { TransformFormat = MultiMesh.TransformFormatEnum.Transform3D, UseColors = true, Mesh = Assets.Model(name).Mesh, InstanceCount = list.Count };
            for (var i = 0; i < list.Count; i++)
            {
                var p = list[i];
                mm.SetInstanceTransform(i, At(p.X, p.Y, p.Z, p.Yaw, p.S));
                // Двух одинаковых деревьев не бывает.
                var own = Math.Abs(Math.Sin(p.X * 12.99 + p.Z * 78.23) * 43758.5) % 1;
                var wood = name is "tree_a" or "mushroom";
                var warm = (own - 0.5) * (wood ? 0.34 : 0.1);
                var light = wood ? 0.86 + own * 7 % 1 * 0.26 : 0.9 + own * 7 % 1 * 0.16;
                mm.SetInstanceColor(i, new((float)(light * (1 + warm * 0.35)), (float)(light * (1 - warm * 0.55)), (float)(light * (1 + warm * 0.5))));
            }
            // Фонарь не заслоняет собственный свет.
            AddChild(new MultiMeshInstance3D { Multimesh = mm, MaterialOverride = mat, CastShadow = name == "lamp" ? GeometryInstance3D.ShadowCastingSetting.Off : GeometryInstance3D.ShadowCastingSetting.On });
        }
        foreach (var p in World.Props)
        {
            if (p.Model == "lamp") Lamp(p.X, p.Y + 3.5 * p.S, p.Z, 0xffb866, 3.2f, 13, true);
            else if (p.Model == "mushroom" && p.S > 1.1) Lamp(p.X, p.Y + 2.1 * p.S, p.Z, 0x7affd8, 0.9f, 7, false);
            else if (p.Model == "tram") Lamp(p.X, p.Y + 4.5, p.Z, 0xffd9a0, 3.2f, 17, false);
        }
    }

    private OmniLight3D Lamp(double x, double y, double z, int color, float energy, float range, bool shadow)
    {
        var l = new OmniLight3D
        {
            Position = new((float)x, (float)y, (float)z), LightColor = Rgb(color), LightEnergy = energy, OmniRange = range, OmniAttenuation = 1.3f, LightSize = 0.15f,
            LightVolumetricFogEnergy = 2.2f, ShadowEnabled = shadow && q == Quality.High, ShadowBias = 0.06f,
            DistanceFadeEnabled = true, DistanceFadeBegin = q == Quality.Low ? 32 : 62, DistanceFadeLength = 18, DistanceFadeShadow = 20,
        };
        AddChild(l);
        return l;
    }

    private void BuildPois()
    {
        var looks = new Dictionary<string, ShaderMaterial>();
        MeshInstance3D Make(string name, double x, double y, double z, double yaw, double s = 1)
        {
            if (!looks.TryGetValue(name, out var mat)) looks[name] = mat = Assets.Prop(name, b);
            var m = new MeshInstance3D { Mesh = Assets.Model(name).Mesh, MaterialOverride = mat, Transform = At(x, y, z, yaw, s) };
            AddChild(m);
            return m;
        }
        foreach (var p in World.Pois)
        {
            switch (p.Kind)
            {
                case "beacon":
                    PoiMeshes[p.Id] = Make("beacon", p.X, p.Y - 0.1, p.Z, p.Yaw);
                    PoiMeshes[p.Id].CastShadow = GeometryInstance3D.ShadowCastingSetting.Off;
                    var mat = new ShaderMaterial { Shader = Assets.Shade("beam") };
                    var beam = new MeshInstance3D
                    {
                        Mesh = new CylinderMesh { TopRadius = 1.6f, BottomRadius = 1, Height = 220, RadialSegments = 20, CapTop = false, CapBottom = false }, MaterialOverride = mat,
                        Position = new((float)p.X, (float)p.Y + 117, (float)p.Z), Visible = false, CastShadow = GeometryInstance3D.ShadowCastingSetting.Off,
                    };
                    AddChild(beam);
                    var light = Lamp(p.X, p.Y + 7.4, p.Z, 0xffa050, 0, 46, false);
                    light.DistanceFadeBegin = 160;
                    light.Visible = false;
                    beacons.Add((beam, mat, light));
                    break;
                case "chest" or "nest": PoiMeshes[p.Id] = Make("chest", p.X, p.Y, p.Z, p.Yaw, p.Kind == "nest" ? 1.45 : 1); break;
                case "altar" or "well" or "mailbox": PoiMeshes[p.Id] = Make(p.Kind, p.X, p.Y, p.Z, p.Yaw); break;
                case "stash": PoiMeshes[p.Id] = Make("crystal", p.X, p.Y - 0.1, p.Z, p.Yaw, 0.42); break;
                case "quest": PoiMeshes[p.Id] = Make(p.Quest switch { "fireflies" => "mushroom", "pearls" => "shellbig", "valves" => "valve", "duel" => "statue", _ => "crystal" }, p.X, p.Y - 0.05, p.Z, p.Yaw, 0.6); break;
            }
        }
        foreach (var p in World.Pads)
        {
            Make("jumppad", p.X, p.Y, p.Z, 0);
            Lamp(p.X, p.Y + 0.9, p.Z, b.Mote, 1.1f, 4.5f, false);
        }
        gateMat = new ShaderMaterial { Shader = Assets.Shade("gate") };
        gateMat.SetShaderParameter("mist", Assets.Mist);
        gate = new MeshInstance3D { Mesh = new PlaneMesh { Size = new(8.4f, 8.4f) }, MaterialOverride = gateMat, Position = World.Arena.G + new Vector3(0, 0.14f, 0), CastShadow = GeometryInstance3D.ShadowCastingSetting.Off };
        AddChild(gate);
    }

    // ------------------------------------------------------------ трава

    private void BuildGrass()
    {
        var tuft = Flora.Tuft();
        var bells = Flora.Bells(b.GrassB, b.Bloom);
        var pebble = Flora.Pebble();
        var stone = Assets.Styled("prop", "rock_a", b, 0, 0.2f, 1);
        var side = (int)Math.Ceiling(reach / Plot) * 2 + 3;
        // Один тихий поток: траве некуда спешить, а игре мешать нельзя.
        new System.Threading.Thread(() => { foreach (var o in orders.GetConsumingEnumerable()) if (o.P.Key == o.Key) sown.Enqueue(Grow(o.P, o.Key, o.X, o.Z)); }) { IsBackground = true, Priority = System.Threading.ThreadPriority.BelowNormal, Name = "трава" }.Start();
        for (var i = 0; i < side * side; i++)
        {
            MultiMeshInstance3D New(Mesh mesh, Material mat, int most, bool shadow)
            {
                var m = new MultiMeshInstance3D
                {
                    Multimesh = new MultiMesh { TransformFormat = MultiMesh.TransformFormatEnum.Transform3D, Mesh = mesh, InstanceCount = most, VisibleInstanceCount = 0 },
                    MaterialOverride = mat, Visible = false, CastShadow = shadow ? GeometryInstance3D.ShadowCastingSetting.On : GeometryInstance3D.ShadowCastingSetting.Off,
                };
                AddChild(m);
                return m;
            }
            free.Add(new Patch { Grass = New(tuft, grass, perPlot, false), Bloom = New(bells, flower, 80, false), Stone = New(pebble, stone, 40, false) });
        }
    }

    private static long KeyOf(int x, int z) => ((long)x << 32) ^ (uint)z;

    /// Ставит на место готовые квадраты и заказывает новые. `now` ждёт, пока всё вырастет: так начинают остров.
    public void Sow(double x, double z, bool now = false)
    {
        int cx = (int)Math.Floor(x / Plot), cz = (int)Math.Floor(z / Plot), n = (int)Math.Ceiling(reach / Plot);
        if (now || cx != sowX || cz != sowZ) foreach (var (key, p) in patches)
        {
            int px = (int)(key >> 32), pz = (int)(uint)key;
            if (Math.Abs(px - cx) <= n + 1 && Math.Abs(pz - cz) <= n + 1) continue;
            patches.Remove(key);
            p.Key = long.MinValue;
            p.Grass.Visible = p.Bloom.Visible = p.Stone.Visible = false;
            free.Add(p);
        }
        if (now || cx != sowX || cz != sowZ)
        {
            (sowX, sowZ) = (cx, cz);
            List<Task> jobs = [];
            for (var i = cx - n; i <= cx + n; i++)
            {
                for (var j = cz - n; j <= cz + n; j++)
                {
                    var key = KeyOf(i, j);
                    if (patches.ContainsKey(key) || free.Count == 0) continue;
                    var p = free[^1];
                    free.RemoveAt(free.Count - 1);
                    p.Key = key;
                    patches[key] = p;
                    int a = i, c = j;
                    if (now) jobs.Add(Task.Run(() => sown.Enqueue(Grow(p, key, a, c))));
                    else orders.Add((p, key, a, c));
                }
            }
            if (now) Task.WaitAll([.. jobs]);
        }
        // По два квадрата за кадр: видеокарта получает новое понемногу.
        for (var k = 0; (now || k < 2) && sown.TryDequeue(out var s); k++)
        {
            if (s.P.Key == s.Key)
            {
                Fill(s.P.Grass, s.Grass, s.G);
                s.P.Grown = s.P.Shown = s.G;
                Fill(s.P.Bloom, s.Bloom, s.B);
                Fill(s.P.Stone, s.Stone, s.S);
            }
            pool.Add(s.Grass);
            pool.Add(s.Bloom);
            pool.Add(s.Stone);
        }
        if (now || Engine.GetProcessFrames() % 16 == 0) Thin(x, z);
    }
    private static readonly ConcurrentBag<float[]> pool = [];
    private static float[] Rent(int n)
    {
        for (var i = pool.Count; i > 0 && pool.TryTake(out var a); i--)
        {
            if (a.Length == n) return a;
            pool.Add(a);
        }
        return new float[n];
    }

    /// Вдали хватает и половины пучков: они стоят в случайном порядке.
    private void Thin(double x, double z)
    {
        foreach (var (key, p) in patches)
        {
            if (!p.Grass.Visible) continue;
            int px = (int)(key >> 32), pz = (int)(uint)key;
            var d = Fast((px + 0.5) * Plot - x, (pz + 0.5) * Plot - z);
            var n = (int)(p.Grown * Clamp(1.25 - d / reach * 0.85, 0.35, 1));
            if (Math.Abs(n - p.Shown) < 40 && n != p.Grown) continue;
            p.Grass.Multimesh.VisibleInstanceCount = p.Shown = n;
        }
    }

    private static void Fill(MultiMeshInstance3D m, float[] data, int n)
    {
        m.Visible = n > 0;
        m.Multimesh.VisibleInstanceCount = n;
        if (n > 0) RenderingServer.MultimeshSetBuffer(m.Multimesh.GetRid(), data);
    }

    private Sown Grow(Patch p, long key, int cx, int cz)
    {
        var w = World;
        var r = new Rng(w.Seed ^ 99 ^ (uint)((cx + 512) * 73856093) ^ (uint)((cz + 512) * 19349663));
        float[] g = Rent(perPlot * 12), f = Rent(80 * 12), st = Rent(40 * 12);
        int gn = 0, fn = 0, sn = 0;
        for (var i = 0; i < perPlot; i++)
        {
            var x = (cx + r.Next()) * Plot;
            var z = (cz + r.Next()) * Plot;
            double turn = r.Next() * Tau, own = r.Next();
            var h = w.Height(x, z);
            if (h < -3 || w.Room(x, z) < 2 || Math.Abs(x) > w.Half || Math.Abs(z) > w.Half) continue;
            var steep = w.Normal(x, z).Y;
            var road = w.Trail[(int)Round((z + w.Half) / Lands.Cell) * w.Grid + (int)Round((x + w.Half) / Lands.Cell)];
            // Камешки лежат у обочин и на склонах, где траве тесно.
            if (sn < 40 && own < 0.03 && steep > 0.7 && road is > 0.15f and < 0.8f || sn < 40 && own < 0.006)
            {
                Set(st, sn++, x, h + 0.02, z, turn, 0.06 + own * 5);
                continue;
            }
            if (steep < 0.84 || road > 0.5 || w.IsClear(x, z)) continue;
            var lush = patchNoise.Fbm(x * 0.05, z * 0.05, 3);
            if (lush < -0.2 && own > 0.3) continue;
            if (fn < 80 && own > 0.955 && lush > 0.02) Set(f, fn++, x, h - 0.03, z, turn, 0.8 + (own - 0.955) * 12);
            else Set(g, gn++, x, h - 0.04, z, turn, 0.75 + own * 0.6 + Math.Max(0, lush) * 0.9);
        }
        return new Sown(p, key, g, gn, f, fn, st, sn);
    }
    private static void Set(float[] a, int n, double x, double y, double z, double turn, double s)
    {
        float c = (float)(Math.Cos(turn) * s), q = (float)(Math.Sin(turn) * s);
        n *= 12;
        a[n] = c; a[n + 1] = 0; a[n + 2] = q; a[n + 3] = (float)x;
        a[n + 4] = 0; a[n + 5] = (float)s; a[n + 6] = 0; a[n + 7] = (float)y;
        a[n + 8] = -q; a[n + 9] = 0; a[n + 10] = c; a[n + 11] = (float)z;
    }

    // ------------------------------------------------------------ воздух

    private GpuParticles3D Drift(int n, Vector3 box, Color color, float size, float life, bool glow)
    {
        var mat = new StandardMaterial3D
        {
            ShadingMode = BaseMaterial3D.ShadingModeEnum.Unshaded, Transparency = BaseMaterial3D.TransparencyEnum.Alpha, VertexColorUseAsAlbedo = true,
            BillboardMode = glow ? BaseMaterial3D.BillboardModeEnum.Particles : BaseMaterial3D.BillboardModeEnum.Disabled, CullMode = BaseMaterial3D.CullModeEnum.Disabled,
            BlendMode = glow ? BaseMaterial3D.BlendModeEnum.Add : BaseMaterial3D.BlendModeEnum.Mix, AlbedoTexture = Dot(glow),
        };
        var fade = new Gradient { Offsets = [0, 0.2f, 0.8f, 1], Colors = [new(1, 1, 1, 0), Colors.White, Colors.White, new(1, 1, 1, 0)] };
        var pm = new ParticleProcessMaterial
        {
            EmissionShape = ParticleProcessMaterial.EmissionShapeEnum.Box, EmissionBoxExtents = box, Direction = new(1, glow ? 0.5f : -0.4f, 0.3f), Spread = 60,
            InitialVelocityMin = 0.15f, InitialVelocityMax = glow ? 0.6f : 1.6f, Gravity = glow ? Vector3.Zero : new(0.1f, -0.12f, 0),
            TurbulenceEnabled = true, TurbulenceNoiseStrength = glow ? 0.5f : 1.3f, TurbulenceNoiseScale = 3, ScaleMin = 0.5f, ScaleMax = 1.4f, Color = color * (glow ? 2.2f : 1),
            ColorRamp = new GradientTexture1D { Gradient = fade }, AngleMin = -180, AngleMax = 180, AngularVelocityMin = -90, AngularVelocityMax = 90,
            ParticleFlagRotateY = !glow,
        };
        var p = new GpuParticles3D
        {
            Amount = n, Lifetime = life, Preprocess = life, LocalCoords = false, ProcessMaterial = pm, DrawPass1 = new QuadMesh { Size = Vector2.One * size * (glow ? 1 : 1.6f), Material = mat },
            VisibilityAabb = new Aabb(-box * 1.5f, box * 3), CastShadow = GeometryInstance3D.ShadowCastingSetting.Off,
        };
        AddChild(p);
        return p;
    }
    public static GradientTexture2D Dot(bool soft) => new()
    {
        Width = 32, Height = 32, Fill = GradientTexture2D.FillEnum.Radial, FillFrom = new(0.5f, 0.5f), FillTo = new(1, 0.5f),
        Gradient = new Gradient { Offsets = soft ? [0, 0.25f, 1] : [0, 0.8f, 0.95f], Colors = soft ? [Colors.White, new(1, 1, 1, 0.55f), new(1, 1, 1, 0)] : [Colors.White, Colors.White, new(1, 1, 1, 0)] },
    };

    // ------------------------------------------------------------ каждый кадр

    /// Сколько горит маяк, от 0 до 1.
    public void SetBeacon(int i, double k)
    {
        var p = fires[i];
        var v = new Vector4((float)p.X, (float)p.Y + 5, (float)p.Z, (float)k);
        if (lit[i] == v) return;
        lit[i] = v;
        foreach (var m in Assets.Lit) m.SetShaderParameter(N.Lit, lit);
        var (beam, mat, light) = beacons[i];
        beam.Visible = light.Visible = k > 0.01;
        mat.SetShaderParameter(N.On, (float)k);
        light.LightEnergy = (float)k * 5;
    }
    public void SetGate(double open)
    {
        if (shownGate == (float)open) return;
        gateMat.SetShaderParameter(N.On, shownGate = (float)open);
    }
    public void Ignite() => ignite = 1;

    public override void _ExitTree() => orders.CompleteAdding();

    public void SetTide(double level)
    {
        waterMesh.Visible = level > World.TideY - 14.5;
        waterMesh.Position = new(0, (float)level, 0);
    }

    public void Frame(Vector3 cam, Vector3 feet, double dt)
    {
        grass.SetShaderParameter(N.Viewer, feet);
        flower.SetShaderParameter(N.Viewer, feet);
        cloudMesh.Position = new(cam.X, (float)World.AbyssY, cam.Z);
        domeMesh.Position = cam;
        motes.Position = petals.Position = cam + new Vector3(0, 2, 0);
        if (Math.Abs(shownIgnite - ignite) > 0.002)
        {
            shownIgnite = (float)Damp(shownIgnite, ignite, 0.8, dt);
            dome.SetShaderParameter(N.Ignite, shownIgnite);
        }
        Sow(cam.X, cam.Z);
    }
}
