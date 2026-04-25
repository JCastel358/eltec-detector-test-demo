# Eltec Adaptive Detector Test Demo

This folder contains a static browser demo for a model-aware pyroelectric detector tray test. Open `index.html` in a browser; no server is required.

The file `adc_sine_fit.py` contains the same core least-squares math in Python so the analysis can be connected later to real ADC readings.

## What The Demo Shows

- Model profiles for Eltec Model 400 and Model 405.
- A tray map with 1 to 50 sensors.
- Adaptive verification from 3 to 50 periods.
- A simple operator state: READY, TESTING, PASS, FAIL.
- A removal list and a CSV export containing failed sensors and reasons.
- A behind-the-scenes view with ADC samples, least-squares sine fit, amplitude, phase, offset, noise, SNR, and periods used.

## Profile Notes

Model 400 is a single 2.0 mm lithium tantalate sensing element with no integral electronics. The datasheet gives typical current responsivity of 0.75 uA/W without filter from 1 Hz to 1 kHz, capacitance of 30 pF, element impedance greater than 5e12 ohms, and a typical thermal breakpoint of 0.25 Hz. Because Model 400 has no integral electronics, the demo assumes an external high-impedance/transimpedance fixture. The voltage amplitude threshold is therefore fixture-dependent.

Model 405 is a thermally compensated POD detector with JFET high-gain electronics. The datasheet gives typical responsivity of 9690 V/W at 8 to 14 um and 1 Hz, typical noise of 13.9 uVrms/sqrt(Hz), offset voltage of 0.8 V to 3.0 V with Rs = 100 kOhm, operating current of 8 uA to 30 uA, and a typical thermal breakpoint of 0.2 Hz.

## The Math

For ADC samples `y[i]` taken at times `t[i]`, with known test angular frequency:

```text
omega = 2 * pi * f
y(t) = a * sin(omega * t) + b * cos(omega * t) + c
```

The code solves the linear least-squares problem for `a`, `b`, and `c`.

```text
amplitude_peak = sqrt(a^2 + b^2)
phase_radians = atan2(b, a)
offset = c
fit(t) = a * sin(omega * t) + b * cos(omega * t) + c
residual_noise_rms = rms(y - fit)
snr_dB = 20 * log10((amplitude_peak / sqrt(2)) / residual_noise_rms)
```

For Model 405:

```text
expected_amplitude_V = responsivity_V_per_W * incident_modulated_power_W
```

For the Model 400 demo fixture:

```text
expected_current_A = current_responsivity_A_per_W * incident_modulated_power_W
expected_amplitude_V = expected_current_A * transimpedance_ohms
```

The thermal time constant estimate comes from the thermal breakpoint:

```text
tau = 1 / (2 * pi * thermal_breakpoint_Hz)
```

The demo uses that to recommend settling periods and to simulate parts that need more cycles before the sine fit is trustworthy.

Run the Python example with:

```bash
python3 adc_sine_fit.py
```

## Sending It As A Website

Because this is a static site, it can be hosted on GitHub Pages, Netlify, Cloudflare Pages, an internal company server, or an S3/static web bucket. The CEO would only need a URL. For a real fixture, the browser UI would likely talk to a small local service or embedded controller that reads the ADC, triggers the IR source/chopper, and returns measurements.

## Important Caveat

The pass/fail amplitude limits in this demo are placeholders around the datasheet-derived expected amplitude. A production test should calibrate these limits from known-good parts and the actual optical fixture: IR source power, distance, modulation depth, filters, optics, ADC range, amplifier gain, and shielding all matter.
