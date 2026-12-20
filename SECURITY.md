# Security

G-Producer runs `ffmpeg` on files named by its configuration and by the program that launches it. It never starts
a shell, never reads stdin and never writes outside the output folder it is given.

To report a problem, write to hello@onairgarage.com. Please do not put passwords, tokens or real station data in
a report. A configuration file that contains a field that looks like a secret is refused by design: credentials
belong in environment variables.
