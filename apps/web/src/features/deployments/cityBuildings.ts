export const buildingStyles = [
  { id: 'hotel', label: 'Art Deco hotel', asset: 'plot_deco_hotel.gltf' },
  { id: 'cafe', label: 'Beach cafe', asset: 'plot_beach_cafe.gltf' },
  { id: 'diner', label: 'Roadside diner', asset: 'plot_diner.gltf' },
  { id: 'motel', label: 'Motor court', asset: 'plot_motel_court.gltf' },
  { id: 'tower', label: 'Glass tower', asset: 'glass_tower.glb' },
] as const;

export type BuildingStyle = typeof buildingStyles[number]['id'];

export function isBuildingStyle(value: unknown): value is BuildingStyle {
  return buildingStyles.some(style => style.id === value);
}

export function defaultBuildingStyle(index: number): BuildingStyle {
  return buildingStyles[index % (buildingStyles.length - 1)].id;
}
