export const DEFAULT_COVER_ASSET = {
  slug: 'hakodate-bay',
  title: '函馆 · 双湾与星城漫游',
  subtitle: 'HAKODATE · RAIL, TRAM & SLOPE WALK',
  location: '日本 · 北海道函馆',
  coords_label: '41°46′N 140°43′E',
  camera: { center: [140.7285, 41.7735], zoom: 12.6, pitch: 56, bearing: -24 },
  data: {
    nodes: [
      { id: 'goryokaku-st', name: '五棱郭站', lng: 140.7336, lat: 41.8034, major: false },
      { id: 'goryokaku-park', name: '五棱郭公园', lng: 140.7568, lat: 41.7969, major: true },
      { id: 'yunokawa', name: '汤之川温泉', lng: 140.7852, lat: 41.7782, major: true },
      { id: 'hakodate-st', name: '函馆站', lng: 140.7269, lat: 41.7737, major: true },
      { id: 'kanemori', name: '金森红砖仓库', lng: 140.7166, lat: 41.7662, major: true },
      { id: 'hachimanzaka', name: '八幡坂', lng: 140.7115, lat: 41.7627, major: false },
      { id: 'mt-hakodate', name: '函馆山展望台', lng: 140.7042, lat: 41.7591, major: true },
      { id: 'tachimachi', name: '立待岬', lng: 140.7219, lat: 41.7445, major: false },
    ],
    routes: [
      {
        id: 'r-rail-1', from: 'goryokaku-st', to: 'hakodate-st', mode: 'rail', label: 'JR 函馆本线',
        coordinates: [
          [140.7336, 41.8034], [140.7343, 41.8019], [140.7348, 41.8002], [140.7349, 41.7984],
          [140.7345, 41.7963], [140.7335, 41.7937], [140.7323, 41.7908], [140.7312, 41.7879],
          [140.7297, 41.7842], [140.7283, 41.7808], [140.7272, 41.7779], [140.7267, 41.7754],
          [140.7269, 41.7737],
        ],
      },
      {
        id: 'r-rail-2', from: 'hakodate-st', to: 'goryokaku-park', mode: 'rail',
        label: '市电 2 / 5 号线 · 松风町、本町',
        coordinates: [
          [140.7269, 41.7737], [140.7280, 41.7728], [140.7288, 41.7723], [140.7313, 41.7716],
          [140.7331, 41.7712], [140.7341, 41.7720], [140.7364, 41.7750], [140.7384, 41.7773],
          [140.7411, 41.7805], [140.7435, 41.7837], [140.7473, 41.7874], [140.7512, 41.7891],
          [140.7521, 41.7913], [140.7535, 41.7943], [140.7568, 41.7969],
        ],
      },
      {
        id: 'r-bus-1', from: 'goryokaku-park', to: 'yunokawa', mode: 'transit',
        label: '本町 · 杉并町 · 汤之川',
        coordinates: [
          [140.7568, 41.7969], [140.7535, 41.7943], [140.7521, 41.7913], [140.7512, 41.7891],
          [140.7549, 41.7892], [140.7591, 41.7890], [140.7637, 41.7883], [140.7668, 41.7872],
          [140.7703, 41.7871], [140.7731, 41.7866], [140.7785, 41.7853], [140.7821, 41.7848],
          [140.7843, 41.7831], [140.7852, 41.7782],
        ],
      },
      {
        id: 'r-bus-2', from: 'hakodate-st', to: 'kanemori', mode: 'transit', label: '函馆湾 · 港区环线',
        coordinates: [
          [140.7269, 41.7737], [140.7277, 41.7727], [140.7267, 41.7720], [140.7252, 41.7720],
          [140.7239, 41.7720], [140.7222, 41.7710], [140.7203, 41.7699], [140.7181, 41.7687],
          [140.7168, 41.7679], [140.7163, 41.7669], [140.7166, 41.7662],
        ],
      },
      {
        id: 'r-bus-3', from: 'kanemori', to: 'tachimachi', mode: 'transit', label: '元町 · 谷地头 · 立待岬',
        coordinates: [
          [140.7166, 41.7662], [140.7164, 41.7655], [140.7152, 41.7647], [140.7156, 41.7636],
          [140.7165, 41.7623], [140.7175, 41.7606], [140.7183, 41.7588], [140.7187, 41.7572],
          [140.7192, 41.7554], [140.7188, 41.7534], [140.7179, 41.7517], [140.7184, 41.7500],
          [140.7195, 41.7490], [140.7204, 41.7471], [140.7206, 41.7455], [140.7219, 41.7445],
        ],
      },
      {
        id: 'r-walk-1', from: 'kanemori', to: 'mt-hakodate', mode: 'walk', label: '八幡坂 · 元町 · 函馆山步道',
        coordinates: [
          [140.7166, 41.7662], [140.7154, 41.7668], [140.7143, 41.7661], [140.7131, 41.7647],
          [140.7115, 41.7627], [140.7127, 41.7620], [140.7136, 41.7611], [140.7130, 41.7598],
          [140.7122, 41.7587], [140.7110, 41.7578], [140.7099, 41.7574], [140.7091, 41.7580],
          [140.7080, 41.7579], [140.7072, 41.7574], [140.7061, 41.7580], [140.7042, 41.7591],
        ],
      },
    ],
  },
};

async function selectActiveCover(db) {
  const { rows: [cover] } = await db.query(`
    SELECT slug, title, subtitle, location, coords_label, camera, data
    FROM cover_assets WHERE active = true ORDER BY updated_at DESC LIMIT 1
  `);
  if (!cover) return;
  // Older seed rows persist across upgrades. Adapt them on read.
  const nodes = cover.data.nodes.map(({ id, name, lng, lat, major, label, coordinates }) => ({
    id, name: name ?? label, lng: lng ?? coordinates?.[0], lat: lat ?? coordinates?.[1], major,
  }));
  return { ...cover, data: { ...cover.data, nodes } };
}

export async function ensureCoverAsset(db) {
  const { slug, title, subtitle, location, coords_label, camera, data } = DEFAULT_COVER_ASSET;
  await db.query(`
    INSERT INTO cover_assets (slug, title, subtitle, location, coords_label, camera, data)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
    ON CONFLICT (slug) DO NOTHING
  `, [slug, title, subtitle, location, coords_label, JSON.stringify(camera), JSON.stringify(data)]);
  return selectActiveCover(db);
}

export async function getActiveCoverAsset(db) {
  const cover = await selectActiveCover(db);
  if (cover) return cover;
  const { rows: [state] } = await db.query('SELECT EXISTS (SELECT 1 FROM cover_assets) AS populated');
  if (!state.populated) return ensureCoverAsset(db);
}
