/**
 * Exact verified local product photography for VMart diagnostic materials.
 * Includes all 54 real AVMLabs SKUs (M0038–M0103) plus legacy demo IDs (m1–m22)
 * for historical order/invoice previews. Admin-uploaded photos via the REST API
 * always take priority over these defaults.
 */
export const MATERIAL_PHOTO_BY_ID: Record<string, string> = {
  // Real AVMLabs 54-SKU Catalog
  M0038: "/materials/M0038.jpg",
  M0039: "/materials/M0039.avif",
  M0043: "/materials/M0043.jpg",
  M0044: "/materials/M0044.jpeg",
  M0045: "/materials/M0045.png",
  M0046: "/materials/M0046.png",
  M0047: "/materials/M0047.jpeg",
  M0048: "/materials/M0048.jpeg",
  M0049: "/materials/M0049.jpeg",
  M0050: "/materials/M0050.jpeg",
  M0052: "/materials/M0052.jpeg",
  M0053: "/materials/M0053.jpeg",
  M0054: "/materials/M0054.jpeg",
  M0055: "/materials/M0055.jpeg",
  M0056: "/materials/M0056.jpeg",
  M0058: "/materials/M0058.png",
  M0059: "/materials/M0059.jpg",
  M0060: "/materials/M0060.jpg",
  M0061: "/materials/M0061.jpeg",
  M0062: "/materials/M0062.jpeg",
  M0063: "/materials/M0063.jpeg",
  M0064: "/materials/M0064.jpeg",
  M0065: "/materials/M0065.jpeg",
  M0066: "/materials/M0066.jpeg",
  M0067: "/materials/M0067.jpeg",
  M0068: "/materials/M0068.jpeg",
  M0069: "/materials/M0069.jpeg",
  M0070: "/materials/M0070.jpeg",
  M0071: "/materials/M0071.jpeg",
  M0072: "/materials/M0072.jpeg",
  M0073: "/materials/M0073.jpeg",
  M0074: "/materials/M0074.jpeg",
  M0075: "/materials/M0075.jpeg",
  M0076: "/materials/M0076.jpeg",
  M0077: "/materials/M0077.jpeg",
  M0078: "/materials/M0078.jpeg",
  M0080: "/materials/M0080.jpeg",
  M0081: "/materials/M0081.jpeg",
  M0082: "/materials/M0082.jpeg",
  M0087: "/materials/M0087.jpeg",
  M0088: "/materials/M0088.jpeg",
  M0089: "/materials/M0089.jpeg",
  M0090: "/materials/M0090.jpeg",
  M0091: "/materials/M0091.jpeg",
  M0092: "/materials/M0092.jpeg",
  M0093: "/materials/M0093.jpeg",
  M0094: "/materials/M0094.jpeg",
  M0095: "/materials/M0095.jpeg",
  M0096: "/materials/M0096.jpeg",
  M0097: "/materials/M0097.jpeg",
  M0098: "/materials/M0098.jpeg",
  M0099: "/materials/M0099.jpg",
  M0100: "/materials/M0100.jpeg",
  M0103: "/materials/M0103.jpg",

  // Legacy demo IDs (preserved for historical invoice previews)
  m1: "/materials/m1.jpg",
  m2: "/materials/m2.jpg",
  m3: "/materials/m3.png",
  m4: "/materials/m4.png",
  m5: "/materials/m5.jpg",
  m6: "/materials/m6.jpg",
  m7: "/materials/m7.jpg",
  m8: "/materials/m8.jpg",
  m9: "/materials/m9.jpg",
  m10: "/materials/m10.png",
  m11: "/materials/m11.jpg",
  m12: "/materials/m12.png",
  m13: "/materials/m13.jpg",
  m14: "/materials/m14.jpg",
  m15: "/materials/m15.jpg",
  m16: "/materials/m16.jpg",
  m17: "/materials/m17.jpg",
  m18: "/materials/m18.jpg",
  m19: "/materials/m19.jpg",
  m20: "/materials/m20.jpg",
  m21: "/materials/m21.png",
  m22: "/materials/m22.jpg",
};

const NAME_TO_PHOTO: [string, string][] = [
  ["edta k2", "/materials/m1.jpg"],
  ["serum gel", "/materials/m2.jpg"],
  ["sodium citrate", "/materials/m3.png"],
  ["safety needle", "/materials/m4.png"],
  ["hba1c", "/materials/m5.jpg"],
  ["lipid profile", "/materials/m6.jpg"],
  ["tsh elisa", "/materials/m7.jpg"],
  ["haematology analyser", "/materials/m8.jpg"],
  ["bench centrifuge", "/materials/m9.jpg"],
  ["dengue", "/materials/m10.png"],
  ["malaria", "/materials/m11.jpg"],
  ["chemistry control", "/materials/m12.png"],
  ["haematology control", "/materials/m13.jpg"],
  ["blood agar", "/materials/m14.jpg"],
  ["sterile transport swab", "/materials/m15.jpg"],
  ["filter pipette tips", "/materials/m16.jpg"],
  ["microscope slides", "/materials/m17.jpg"],
  ["nitrile gloves", "/materials/m18.jpg"],
  ["disposable lab coat", "/materials/m19.jpg"],
  ["sample transport box", "/materials/m20.jpg"],
  ["sharps container", "/materials/m21.png"],
  ["thermal barcode labels", "/materials/m22.jpg"],
];

export function resolveMaterialPhoto(
  materialId?: string,
  name = ""
): string | undefined {
  if (materialId && MATERIAL_PHOTO_BY_ID[materialId]) {
    return MATERIAL_PHOTO_BY_ID[materialId];
  }
  const lower = name.toLowerCase();
  for (const [key, src] of NAME_TO_PHOTO) {
    if (lower.includes(key)) return src;
  }
  return undefined;
}
