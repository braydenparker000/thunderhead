// Times the RAW stage on a file: cargo run --release --example time -- <file.RAF> [proxy.bin [mosaic.bin]]
// With a second argument, also writes the proxy as raw RGBA u16 little-endian for checking; with a third, the
// mosaic (meta's fullWidth x fullHeight u16 little-endian).
fn main() -> Result<(), String> {
  let mut args = std::env::args().skip(1);
  let p = args.next().ok_or("a raw file")?;
  let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
  let t = std::time::Instant::now();
  let mut d = th_raw::decode_native(&bytes)?;
  println!("{:?} {}x{} {}", t.elapsed(), d.width(), d.height(), d.meta());
  let le = |v: Vec<u16>| -> Vec<u8> { v.iter().flat_map(|x| x.to_le_bytes()).collect() };
  if let Some(out) = args.next() { std::fs::write(out, le(d.proxy())).map_err(|e| e.to_string())?; }
  if let Some(out) = args.next() { std::fs::write(out, le(d.mosaic())).map_err(|e| e.to_string())?; }
  Ok(())
}
