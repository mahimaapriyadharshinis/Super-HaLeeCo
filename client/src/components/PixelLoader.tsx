interface Props {
  label?: string;
  subtext?: string;
}

const DIAGONAL_STEPS = [0, 1, 2, 3, 4];

export default function PixelLoader({ label = 'LOADING..', subtext }: Props) {
  return (
    <div className="pixel-loader" role="status" aria-live="polite" aria-label={label}>
      <svg
        className="pixel-loader-svg"
        viewBox="0 0 26 26"
        width="64"
        height="64"
        shapeRendering="crispEdges"
        aria-hidden="true"
      >
        {/* 12 o'clock */}
        <g className="pixel-spoke pixel-spoke-0">
          <rect x="12" y="1" width="2" height="6" />
        </g>

        {/* 1:30 */}
        <g className="pixel-spoke pixel-spoke-1">
          {DIAGONAL_STEPS.map((s) => (
            <rect key={s} x={16 + s} y={8 - s} width="2" height="2" />
          ))}
        </g>

        {/* 3 o'clock */}
        <g className="pixel-spoke pixel-spoke-2">
          <rect x="19" y="12" width="6" height="2" />
        </g>

        {/* 4:30 */}
        <g className="pixel-spoke pixel-spoke-3">
          {DIAGONAL_STEPS.map((s) => (
            <rect key={s} x={16 + s} y={16 + s} width="2" height="2" />
          ))}
        </g>

        {/* 6 o'clock */}
        <g className="pixel-spoke pixel-spoke-4">
          <rect x="12" y="19" width="2" height="6" />
        </g>

        {/* 7:30 */}
        <g className="pixel-spoke pixel-spoke-5">
          {DIAGONAL_STEPS.map((s) => (
            <rect key={s} x={8 - s} y={16 + s} width="2" height="2" />
          ))}
        </g>

        {/* 9 o'clock */}
        <g className="pixel-spoke pixel-spoke-6">
          <rect x="1" y="12" width="6" height="2" />
        </g>

        {/* 10:30 */}
        <g className="pixel-spoke pixel-spoke-7">
          {DIAGONAL_STEPS.map((s) => (
            <rect key={s} x={8 - s} y={8 - s} width="2" height="2" />
          ))}
        </g>
      </svg>

      <div className="pixel-loader-label">{label}</div>
      {subtext && <div className="pixel-loader-subtext">{subtext}</div>}
    </div>
  );
}
