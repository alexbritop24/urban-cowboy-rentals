import catalog from "../../data/publicRentalCatalog.json";

export const equipmentPhotos = new Map(
  catalog.map((item) => [item.name, "/rental-thumbnails/" + item.id + ".webp"]),
);
