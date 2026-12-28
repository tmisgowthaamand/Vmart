/**
 * Exact verified local product photography for all 22 VMart diagnostic materials.
 * Stored in /public/materials/ for fast local loading, zero CORS issues, and zero broken links.
 */
export const MATERIAL_PHOTO_BY_ID: Record<string, string> = {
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
