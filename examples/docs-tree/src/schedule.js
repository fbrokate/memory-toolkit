/** Water a bed when its soil is dry and no rain is expected. */
export function shouldWater({ soilMoisture, rainExpected }) {
  return soilMoisture < 0.3 && !rainExpected;
}
