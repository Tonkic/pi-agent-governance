//! Standalone lane-layout experiment. No repository access or Git invocation.
//! Line 1: mainline numeric IDs. Subsequent lines: commit ID then parent IDs.
use std::collections::{BTreeMap, HashSet};
use std::io::{self, Read};

const MAX_BYTES: u64 = 3 * 1024 * 1024;
const MAX_ROWS: usize = 5000;

fn free(used: &[bool; 65]) -> Result<i32, &'static str> {
    (1..=63)
        .map(|n| if n % 2 == 1 { (n + 1) / 2 } else { -n / 2 })
        .find(|&lane| !used[(lane + 32) as usize])
        .ok_or("lane limit")
}

fn ids(line: &str) -> Result<Vec<u32>, &'static str> {
    line.split_ascii_whitespace()
        .map(|s| s.parse::<u32>().map_err(|_| "invalid id"))
        .collect()
}

fn layout(input: &str) -> Result<String, &'static str> {
    let mut lines = input.lines();
    let axis = ids(lines.next().ok_or("missing axis")?)?;
    if axis.len() > MAX_ROWS {
        return Err("axis limit");
    }
    let main: HashSet<_> = axis.into_iter().collect();
    let mut seen = HashSet::new();
    let mut pending = BTreeMap::new();
    let mut used = [false; 65];
    let mut columns = Vec::new();
    let mut extent = 0;
    for line in lines {
        let row = ids(line)?;
        let (&id, parents) = row.split_first().ok_or("empty row")?;
        if columns.len() >= MAX_ROWS || parents.len() > 64 {
            return Err("row limit");
        }
        if !seen.insert(id) || parents.iter().any(|p| seen.contains(p)) {
            return Err("invalid topology");
        }
        let lane = if main.contains(&id) {
            0
        } else if let Some(lane) = pending.remove(&id) {
            lane
        } else {
            free(&used)?
        };
        used[(lane + 32) as usize] = false;
        columns.push(lane);
        extent = extent.max(lane.abs());
        for (index, &parent) in parents.iter().enumerate() {
            if main.contains(&parent) || pending.contains_key(&parent) {
                continue;
            }
            let next = if index == 0 && lane != 0 { lane } else { free(&used)? };
            used[(next + 32) as usize] = true;
            pending.insert(parent, next);
            extent = extent.max(next.abs());
        }
    }
    let edges = pending.iter().map(|(id, lane)| format!("[{id},{lane}]")).collect::<Vec<_>>();
    Ok(format!("{{\"columns\":{columns:?},\"pending\":[{}],\"extent\":{extent}}}", edges.join(",")))
}

fn main() -> Result<(), &'static str> {
    let mut input = String::new();
    let size = io::stdin().take(MAX_BYTES + 1).read_to_string(&mut input).map_err(|_| "input")?;
    if size as u64 > MAX_BYTES {
        return Err("input limit");
    }
    println!("{}", layout(&input)?);
    Ok(())
}
