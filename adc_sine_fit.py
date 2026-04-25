"""Known-frequency sine fitting for pyroelectric detector ADC data.

This is the small production-shaped core behind the website demo. A real
fixture would replace the simulated samples with ADC readings from the test
electronics, then compare the fitted values against the selected model profile.
"""

from __future__ import annotations

from dataclasses import dataclass
from math import atan2, cos, degrees, exp, hypot, log10, pi, sin, sqrt
from random import gauss
from typing import Iterable, Sequence


ADC_BITS = 16
ADC_VREF = 5.0


MODEL_PROFILES = {
    "400": {
        "thermal_breakpoint_hz": 0.25,
        "responsivity_kind": "current",
        "current_responsivity_a_per_w": 0.75e-6,
        "transimpedance_ohm": 5e10,
        "offset_min_v": 2.25,
        "offset_max_v": 2.75,
        "amplitude_low_factor": 0.55,
        "amplitude_high_factor": 1.45,
        "noise_max_vrms": 0.002,
        "phase_tolerance_deg": 55.0,
    },
    "405": {
        "thermal_breakpoint_hz": 0.2,
        "responsivity_kind": "voltage",
        "voltage_responsivity_v_per_w": 9690.0,
        "offset_min_v": 0.8,
        "offset_max_v": 3.0,
        "amplitude_low_factor": 0.6,
        "amplitude_high_factor": 1.4,
        "noise_max_vrms": 0.00012,
        "phase_tolerance_deg": 45.0,
    },
}


@dataclass(frozen=True)
class SineFitResult:
    amplitude_peak_v: float
    phase_deg: float
    offset_v: float
    noise_rms_v: float
    snr_db: float
    a_sin: float
    b_cos: float


def adc_codes_to_volts(codes: Iterable[int], bits: int = ADC_BITS, vref: float = ADC_VREF) -> list[float]:
    full_scale = (2**bits) - 1
    return [(max(0, min(full_scale, int(code))) / full_scale) * vref for code in codes]


def thermal_tau_seconds(model: str) -> float:
    profile = MODEL_PROFILES[model]
    return 1.0 / (2.0 * pi * profile["thermal_breakpoint_hz"])


def expected_amplitude_v(model: str, incident_power_w: float) -> float:
    profile = MODEL_PROFILES[model]
    if profile["responsivity_kind"] == "voltage":
        return profile["voltage_responsivity_v_per_w"] * incident_power_w
    current_a = profile["current_responsivity_a_per_w"] * incident_power_w
    return current_a * profile["transimpedance_ohm"]


def fit_sine_known_frequency(
    volts: Sequence[float],
    sample_rate_hz: float,
    frequency_hz: float,
) -> SineFitResult:
    """Fit y = a*sin(wt) + b*cos(wt) + c to sampled detector voltage."""
    omega = 2.0 * pi * frequency_hz
    normal = [[0.0, 0.0, 0.0, 0.0] for _ in range(3)]

    for index, y_value in enumerate(volts):
        t = index / sample_rate_hz
        row = [sin(omega * t), cos(omega * t), 1.0]
        for r in range(3):
            for c in range(3):
                normal[r][c] += row[r] * row[c]
            normal[r][3] += row[r] * y_value

    a_sin, b_cos, offset = _solve_3x3(normal)
    fitted = []
    residuals = []
    for index, y_value in enumerate(volts):
        t = index / sample_rate_hz
        fit_value = a_sin * sin(omega * t) + b_cos * cos(omega * t) + offset
        fitted.append(fit_value)
        residuals.append(y_value - fit_value)

    amplitude = hypot(a_sin, b_cos)
    phase_deg = degrees(atan2(b_cos, a_sin))
    denom = max(1, len(residuals) - 3)
    noise_rms = sqrt(sum(value * value for value in residuals) / denom)
    snr_db = 20.0 * log10(max(amplitude / sqrt(2.0), 1e-30) / max(noise_rms, 1e-30))

    return SineFitResult(
        amplitude_peak_v=amplitude,
        phase_deg=phase_deg,
        offset_v=offset,
        noise_rms_v=noise_rms,
        snr_db=snr_db,
        a_sin=a_sin,
        b_cos=b_cos,
    )


def classify_fit(model: str, fit: SineFitResult, incident_power_w: float) -> tuple[bool, list[str]]:
    profile = MODEL_PROFILES[model]
    expected = expected_amplitude_v(model, incident_power_w)
    min_amplitude = expected * profile["amplitude_low_factor"]
    max_amplitude = expected * profile["amplitude_high_factor"]
    reasons: list[str] = []

    if fit.amplitude_peak_v < min_amplitude:
        reasons.append(f"amplitude below limit: {fit.amplitude_peak_v:.6f} V < {min_amplitude:.6f} V")
    if fit.amplitude_peak_v > max_amplitude:
        reasons.append(f"amplitude above limit: {fit.amplitude_peak_v:.6f} V > {max_amplitude:.6f} V")
    if fit.offset_v < profile["offset_min_v"] or fit.offset_v > profile["offset_max_v"]:
        reasons.append(f"offset outside range: {fit.offset_v:.4f} V")
    if fit.noise_rms_v > profile["noise_max_vrms"]:
        reasons.append(f"noise above limit: {fit.noise_rms_v:.6f} Vrms")
    if abs(fit.phase_deg) > profile["phase_tolerance_deg"]:
        reasons.append(f"phase outside tolerance: {fit.phase_deg:.2f} deg")

    return len(reasons) == 0, reasons


def _solve_3x3(matrix: list[list[float]]) -> tuple[float, float, float]:
    m = [row[:] for row in matrix]
    for pivot in range(3):
        best = max(range(pivot, 3), key=lambda row: abs(m[row][pivot]))
        if best != pivot:
            m[pivot], m[best] = m[best], m[pivot]

        divisor = m[pivot][pivot] or 1e-30
        for col in range(pivot, 4):
            m[pivot][col] /= divisor

        for row in range(3):
            if row == pivot:
                continue
            factor = m[row][pivot]
            for col in range(pivot, 4):
                m[row][col] -= factor * m[pivot][col]

    return m[0][3], m[1][3], m[2][3]


def _demo_adc_codes(model: str = "405") -> list[int]:
    sample_rate_hz = 96.0
    frequency_hz = 1.0 if model == "405" else 10.0
    periods = 5
    incident_power_w = 1e-6
    amplitude = expected_amplitude_v(model, incident_power_w)
    offset = 1.85 if model == "405" else 2.5
    tau = thermal_tau_seconds(model)
    settle = 1.0 - exp(-(periods / frequency_hz) / tau)
    full_scale = (2**ADC_BITS) - 1
    codes = []

    for index in range(int(sample_rate_hz * periods / frequency_hz)):
        t = index / sample_rate_hz
        volts = offset + amplitude * settle * sin(2.0 * pi * frequency_hz * t) + gauss(0.0, amplitude * 0.01)
        code = round(max(0.0, min(ADC_VREF, volts)) / ADC_VREF * full_scale)
        codes.append(code)
    return codes


if __name__ == "__main__":
    selected_model = "405"
    frequency = 1.0
    sample_rate = 96.0
    power_w = 1e-6
    adc_codes = _demo_adc_codes(selected_model)
    volts_in = adc_codes_to_volts(adc_codes)
    result = fit_sine_known_frequency(volts_in, sample_rate, frequency)
    passed, failure_reasons = classify_fit(selected_model, result, power_w)
    print(result)
    print("PASS" if passed else "FAIL")
    for reason in failure_reasons:
        print("-", reason)
