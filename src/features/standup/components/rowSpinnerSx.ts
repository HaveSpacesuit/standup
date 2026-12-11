import { keyframes } from '@mui/material/styles'

const rowSpinnerTurn = keyframes`
  to { transform: rotate(360deg); }
`

// The theme stops spinners outright under reduced motion; this one is the row's only sign it is updating, so keep a
// slow turn. MUI still holds the arc's length still.
export const rowSpinnerSx = {
  flex: 'none',
  '@media (prefers-reduced-motion: reduce)': {
    animation: `${rowSpinnerTurn} 6s linear infinite`,
  },
} as const
