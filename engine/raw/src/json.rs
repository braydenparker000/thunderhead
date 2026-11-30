//! The metadata's JSON, by hand (serde_json would add to the wasm for a dozen fields): numbers that are not
//! finite are written 0, and strings are escaped as JSON has them (Rust's `{:?}` writes `\u{..}`, which is not JSON).

/// A number: as Rust writes it (never an exponent, so always valid JSON), or 0 for NaN and the infinities.
pub fn num(x: f32) -> String { if x.is_finite() { format!("{x}") } else { "0".into() } }

/// Numbers joined with commas, for inside `[` `]`.
pub fn list(v: &[f32]) -> String { v.iter().map(|&x| num(x)).collect::<Vec<_>>().join(",") }

/// A string in quotes: `"` and `\` escaped, control characters as `\u00XX`, the rest as it is (UTF-8).
pub fn text(s: &str) -> String {
  let mut out = String::with_capacity(s.len() + 2);
  out.push('"');
  for c in s.chars() {
    match c {
      '"' => out.push_str("\\\""),
      '\\' => out.push_str("\\\\"),
      '\n' => out.push_str("\\n"),
      '\r' => out.push_str("\\r"),
      '\t' => out.push_str("\\t"),
      c if (c as u32) < 0x20 || c == '\u{2028}' || c == '\u{2029}' => out.push_str(&format!("\\u{:04x}", c as u32)),
      c => out.push(c),
    }
  }
  out.push('"');
  out
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn numbers_are_json_numbers() {
    assert_eq!(list(&[1.5, f32::NAN, f32::INFINITY, -f32::INFINITY, 1e-7, 3e20, -0.25]), "1.5,0,0,0,0.0000001,300000000000000000000,-0.25");
  }
  #[test]
  fn strings_are_escaped_as_json_has_them() {
    assert_eq!(text("Fujifilm"), "\"Fujifilm\"");
    assert_eq!(text("a\"b\\c\nd\u{1}e\u{7f}é\u{2028}"), "\"a\\\"b\\\\c\\nd\\u0001e\u{7f}é\\u2028\"");
  }
}
