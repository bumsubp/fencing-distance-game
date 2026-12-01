// Reference body: the prototype's 175 cm fencer, in cm.
const REF_HEIGHT = 175;
const REF = { thigh: 45, shin: 44, ankleH: 8, torso: 52, neckHead: 17, upper: 30, fore: 26, shoulderDrop: 5 };

/** Scale the reference body linearly to `heightCm`. All values in cm. */
export function scaleBody(heightCm) {
  const k = heightCm / REF_HEIGHT;
  const body = { height: heightCm };
  for (const [name, v] of Object.entries(REF)) body[name] = v * k;
  body.footLen = 0.15 * heightCm;
  return body;
}
