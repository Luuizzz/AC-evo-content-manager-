//! Answers from other machines (an evoview server, another ACECM, a content
//! share), made into what the page expects: numbers are numbers, texts have
//! an end, and what nobody reads is left out.
//!
//! ⚠ The page puts numbers into its HTML as they are.

use serde_json::Value;

/// The largest whole number a page can hold exactly.
const MAX_INT: i64 = 1 << 53;

pub fn clip(s: &str, max: usize) -> String {
    s.chars().map(|c| if c.is_control() { ' ' } else { c }).take(max).collect::<String>().trim().to_string()
}

/// A text to show, cut at `max` characters.
pub fn text(v: Option<&Value>, max: usize) -> String {
    match v {
        Some(Value::String(s)) => clip(s, max),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// A name something is known by. ⚠ Half of one names something else, so one
/// that is too long is none.
pub fn name(v: Option<&Value>, max: usize) -> Option<String> {
    v.and_then(|v| v.as_str()).filter(|s| !s.is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)).map(String::from)
}

pub fn names(v: Option<&Value>, items: usize, max: usize) -> Vec<String> {
    v.and_then(|v| v.as_array()).into_iter().flatten().filter_map(|x| name(Some(x), max)).take(items).collect()
}

/// A finite number (also one written as text).
pub fn num(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) if s.len() <= 32 => s.trim().parse().ok(),
        _ => None,
    }.filter(|x| x.is_finite())
}

pub fn int(v: Option<&Value>) -> Option<i64> {
    num(v).map(|x| (x.round() as i64).clamp(-MAX_INT, MAX_INT))
}

/// A count, a size or a time: never below zero.
pub fn count(v: Option<&Value>) -> i64 {
    int(v).unwrap_or(0).max(0)
}

pub fn flag(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        Some(Value::String(s)) => !s.is_empty(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_what_it_says_it_is() {
        assert_eq!(text(Some(&json!("a\r\nb<c>")), 4), "a  b");
        assert_eq!(text(Some(&json!("ñ".repeat(9))), 3), "ñññ");
        assert_eq!(text(Some(&json!({"a": 1})), 9), "");
        assert_eq!(text(Some(&json!(12)), 9), "12");
        assert_eq!(names(Some(&json!(["a", 1, "", "toolong", "b\n", "c", "d"])), 2, 3), ["a", "c"]);
        assert!(names(Some(&json!("abc")), 9, 9).is_empty());
        for (v, want) in [(json!(3), Some(3)), (json!(2.6), Some(3)), (json!(" 7 "), Some(7)), (json!("<img>"), None), (json!("inf"), None),
            (json!("NaN"), None), (json!([1]), None), (json!(1e300), Some(MAX_INT)), (json!(u64::MAX), Some(MAX_INT))] {
            assert_eq!(int(Some(&v)), want, "{v}");
        }
        assert_eq!((count(Some(&json!(-5))), count(None)), (0, 0));
        assert!(flag(Some(&json!(true))) && !flag(Some(&json!(""))) && !flag(Some(&json!(0))) && !flag(None));
    }
}
