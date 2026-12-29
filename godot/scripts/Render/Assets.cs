using System.Collections.Generic;
using System.Linq;
using Godot;

namespace Vastro;

/// Из чего сделана вещь. Числа из STUFF в src/game/render/materials.ts.
public readonly record struct Stuff(float Metal = 0, float Gloss = 0.2f, float Relief = 0, float Grain = 0, float Moss = 0, float Through = 0);

/// Имена параметров, которые меняются каждый кадр: созданы один раз, чтобы не сорить памятью.
public static class N
{
    public static readonly StringName Hurt = "hurt", Dead = "dead", Flash = "flash", Speed = "speed", Zoom = "zoom", On = "on", Viewer = "viewer", Ignite = "ignite", Lit = "lit";
}

/// Модели, рисованные текстуры и материалы. Всё грузится до начала игры, чтобы в бою ничего не догружалось.
public static class Assets
{
    public static Texture2DArray Surf = null!;
    public static ImageTexture Mist = null!;
    private static readonly Dictionary<string, (Mesh Mesh, Texture2D Map)> meshes = [];
    private static readonly Dictionary<string, Shader> shaders = [];
    public static readonly List<ShaderMaterial> Lit = [];

    private static readonly Stuff Stone = new(Relief: 1.2f, Grain: 1, Moss: 0.85f, Gloss: 0.1f), Tree = new(Relief: 1, Grain: 0.7f, Gloss: 0.12f, Through: 0.5f, Moss: 0.25f),
        Brass = new(Metal: 0.95f, Relief: 0.9f, Grain: 0.9f, Gloss: 0.35f, Moss: 0.3f), Ceramic = new(Metal: 0.85f, Relief: 0.6f, Grain: 0.35f, Gloss: 0.75f);
    public static Stuff StuffOf(string m) => m switch
    {
        "rock_a" or "rock_b" or "arch" or "pillar" => Stone,
        "statue" => Stone with { Moss = 0.6f },
        "altar" or "well" => Stone with { Metal = 0.7f, Moss = 0.5f },
        "tree_a" => Tree,
        "mushroom" => Tree with { Gloss = 0.45f, Through = 0.8f },
        "crystal" => new(Gloss: 0.95f, Relief: 0.3f, Grain: 0.15f, Through: 0.6f),
        "lamp" or "beacon" => Brass with { Moss = 0 },
        "tram" => Brass with { Moss = 0, Gloss = 0.45f },
        "chest" or "valve" or "mailbox" or "jumppad" => Brass with { Moss = 0.1f },
        "boat" => new(Metal: 0.8f, Relief: 1.1f, Grain: 1, Gloss: 0.15f, Moss: 0.6f),
        "shellbig" => new(Gloss: 0.6f, Relief: 0.8f, Grain: 0.5f, Moss: 0.4f),
        "c_gunner" => Ceramic,
        "crab" => new(Gloss: 0.6f, Metal: 0.8f, Relief: 0.8f, Grain: 0.6f),
        "jelly" => new(Gloss: 0.9f, Relief: 0.4f, Through: 0.9f),
        "moth" => new(Gloss: 0.2f, Through: 0.7f),
        "mothqueen" => new(Gloss: 0.25f, Through: 0.6f, Relief: 0.8f),
        _ when m.StartsWith("w_") => new(Metal: 1, Gloss: 0.6f, Relief: 0.7f, Grain: 0.8f),
        _ => new(Relief: 0.7f, Grain: 0.5f, Gloss: 0.3f, Metal: 0.7f),
    };
    private static float GlowOf(string m) => m switch
    {
        "lamp" or "tram" or "crystal" or "mushroom" => 1.5f,
        "mailbox" => 1.3f,
        "boat" or "shellbig" => 1,
        "tree_a" => 0.5f,
        _ => 0.7f,
    };

    public static Shader Shade(string name) => shaders.TryGetValue(name, out var s) ? s : shaders[name] = GD.Load<Shader>($"res://shaders/{name}.gdshader");

    public static void Load()
    {
        var layers = new Godot.Collections.Array<Image>();
        foreach (var n in new[] { "turf", "path", "rock", "grain" })
        {
            var img = GD.Load<Texture2D>($"res://assets/tex/{n}.png").GetImage();
            img.GenerateMipmaps();
            layers.Add(img);
        }
        Surf = new Texture2DArray();
        Surf.CreateFromImages(layers);
        var mist = GD.Load<Texture2D>("res://assets/tex/mist.png").GetImage();
        mist.GenerateMipmaps();
        Mist = ImageTexture.CreateFromImage(mist);
    }

    /// Неподвижная модель одной сеткой, уже в метрах.
    public static (Mesh Mesh, Texture2D Map) Model(string name)
    {
        if (meshes.TryGetValue(name, out var got)) return got;
        var root = GD.Load<PackedScene>($"res://assets/models/{name}.glb").Instantiate<Node3D>();
        var node = root.FindChildren("*", "MeshInstance3D", true, false).OfType<MeshInstance3D>().First();
        var at = Transform3D.Identity;
        for (Node n = node; n is Node3D n3; n = n.GetParent())
        {
            at = n3.Transform * at;
            if (n == root) break;
        }
        var mesh = node.Mesh;
        var map = (mesh.SurfaceGetMaterial(0) as BaseMaterial3D)?.AlbedoTexture ?? new PlaceholderTexture2D();
        if (!at.IsEqualApprox(Transform3D.Identity))
        {
            var st = new SurfaceTool();
            st.AppendFrom(mesh, 0, at);
            mesh = st.Commit();
        }
        root.Free();
        return meshes[name] = (mesh, map);
    }

    public static ShaderMaterial Styled(string shader, string model, Biome b, float glow, float rim, float size, bool moss = true)
    {
        var s = StuffOf(model);
        var m = new ShaderMaterial { Shader = Shade(shader) };
        m.SetShaderParameter("surf", Surf);
        m.SetShaderParameter("map", Model(model).Map);
        m.SetShaderParameter("rim_color", U.Lin(b.HemiSky));
        m.SetShaderParameter("moss_color", U.Lin(b.GrassA).Lerp(U.Lin(b.GrassB), 0.35f));
        m.SetShaderParameter("dust_color", U.Lin(b.Dirt));
        m.SetShaderParameter("metal", s.Metal);
        m.SetShaderParameter("gloss", s.Gloss);
        m.SetShaderParameter("relief", s.Relief);
        m.SetShaderParameter("grain", s.Grain);
        m.SetShaderParameter("moss", moss ? s.Moss : 0);
        m.SetShaderParameter("through", s.Through);
        m.SetShaderParameter("glow", glow);
        m.SetShaderParameter("rim", rim);
        m.SetShaderParameter("size", size);
        Lit.Add(m);
        return m;
    }
    public static ShaderMaterial Prop(string model, Biome b)
    {
        var m = Styled("prop", model, b, GlowOf(model), 0.35f, 1);
        m.SetShaderParameter("sway", model is "tree_a" ? 0.008f : model == "mushroom" ? 0.004f : 0f);
        return m;
    }
}
