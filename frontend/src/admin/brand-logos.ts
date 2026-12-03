/**
 * The company's own logos, shipped with the software (frontend/public/brand). A restaurant whose name is one of
 * these shows and prints its logo without anyone having to upload it; a logo chosen in Settings always wins.
 */
const LOGOS: [RegExp, string][] = [
  [/bonwei/i, '/brand/bonwei.png'],
  [/pav[eé]/i, '/brand/pave-cafe.png'],
]

export function builtInLogo(name: string | undefined): string {
  return LOGOS.find(([pattern]) => pattern.test(name || ''))?.[1] || ''
}

/** The logo to show for a name: the uploaded one, or the company's own when the name is one of its restaurants. */
export const logoFor = (name: string | undefined, uploaded?: string) => uploaded || builtInLogo(name)
