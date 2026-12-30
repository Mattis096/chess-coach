//! Fabrique le réseau NNUE : parties contre soi-même, puis entraînement.

mod generate;
mod label;
mod record;
mod train;

const HELP: &str = "\
entrainement generer <préfixe> [--positions N] [--fils N] [--noeuds N] [--graine N] [--classique]
entrainement entrainer <réseau> <fichiers…> [--epoques N] [--fils N] [--lot N] [--pas X]
                                            [--resultat X] [--graine N]
entrainement bilan <fichiers…>
entrainement noter <sortie> <fichiers…> --stockfish <binaire> [--noeuds N] [--fils N]
                                        [--un-sur N] [--nombre N]
entrainement separer <préfixe> <positions notées…>";

struct Args {
    words: Vec<String>,
    options: Vec<(String, String)>,
}

impl Args {
    fn parse() -> Args {
        let mut args = Args { words: Vec::new(), options: Vec::new() };
        let mut raw = std::env::args().skip(1).peekable();
        while let Some(a) = raw.next() {
            match a.strip_prefix("--") {
                Some(name) => {
                    let value = raw.next_if(|v| !v.starts_with("--")).unwrap_or_default();
                    args.options.push((name.into(), value));
                }
                None => args.words.push(a),
            }
        }
        args
    }

    fn has(&self, name: &str) -> bool {
        self.options.iter().any(|(n, _)| n == name)
    }

    /// Valeur d'une option, ou la valeur par défaut si elle est absente ou illisible.
    fn get<T: std::str::FromStr>(&self, name: &str, default: T) -> T {
        let found = self.options.iter().find(|(n, _)| n == name);
        match found.map(|(n, v)| (n, v.parse())) {
            Some((_, Ok(v))) => v,
            Some((n, Err(_))) => {
                eprintln!("valeur illisible pour --{n}");
                std::process::exit(1)
            }
            None => default,
        }
    }
}

fn main() -> std::io::Result<()> {
    let args = Args::parse();
    let cores = std::thread::available_parallelism().map_or(4, |n| n.get());
    let words: Vec<&str> = args.words.iter().map(String::as_str).collect();
    match words.as_slice() {
        ["generer", output] => generate::run(&generate::Settings {
            output: output.to_string(),
            positions: args.get("positions", 1_000_000),
            threads: args.get("fils", cores),
            nodes: args.get("noeuds", 1500),
            seed: args.get("graine", 1),
            classical: args.has("classique"),
        }),
        ["entrainer", output, _, ..] => {
            let data = record::load(&args.words[2..])?;
            train::run(
                &data,
                &train::Settings {
                    output: output.to_string(),
                    epochs: args.get("epoques", 20),
                    threads: args.get("fils", cores),
                    batch: args.get("lot", 16_384),
                    rate: args.get("pas", 0.001),
                    result_weight: args.get("resultat", 0.3),
                    seed: args.get("graine", 1),
                },
            )
        }
        ["bilan", _, ..] => {
            let data = record::load(&args.words[1..])?;
            let share =
                |r| data.iter().filter(|x| x.result() == r).count() as f64 / data.len() as f64;
            println!(
                "{} positions ; défaites {:.1} %, nulles {:.1} %, victoires {:.1} % ; échelle {:.0}",
                data.len(),
                100.0 * share(0),
                100.0 * share(1),
                100.0 * share(2),
                train::fit_scale(&data)
            );
            Ok(())
        }
        ["noter", output, _, ..] if args.has("stockfish") => {
            let data = record::load(&args.words[2..])?;
            label::run(
                &data,
                &label::Settings {
                    output: output.to_string(),
                    teacher: args.get("stockfish", String::new()),
                    nodes: args.get("noeuds", 5_000),
                    threads: args.get("fils", cores),
                    stride: args.get("un-sur", 1),
                    count: args.get("nombre", usize::MAX),
                },
            )
        }
        ["separer", prefix, _, ..] => label::split(&record::load(&args.words[2..])?, prefix),
        _ => {
            eprintln!("{HELP}");
            std::process::exit(1)
        }
    }
}
