import { cn } from '../lib/utils'

type LogoProps = { size?: 'sm' | 'lg'; collapse?: boolean }

const VARIANTS = [
  { suffix: '', theme: 'logo-on-light' },
  { suffix: '-dark', theme: 'logo-on-dark' },
]

/** `collapse` leaves only the mark when the header gets too narrow for the wordmark. */
export function Logo({ size = 'sm', collapse = false }: LogoProps) {
  const height = size === 'lg' ? 'h-14' : 'h-10'
  return (
    <span role="img" aria-label="digarr" className="inline-flex shrink-0">
      {VARIANTS.map(({ suffix, theme }) => (
        <span key={theme} className={theme}>
          {collapse && (
            <img
              src={`/brand/digarr-mark${suffix}.svg`}
              alt=""
              className={cn(height, 'w-auto min-[32rem]:hidden')}
            />
          )}
          <img
            src={`/brand/digarr-lockup${suffix}.svg`}
            alt=""
            className={cn(height, 'w-auto', collapse && 'hidden min-[32rem]:block')}
          />
        </span>
      ))}
    </span>
  )
}
