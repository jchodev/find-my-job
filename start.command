#!/bin/sh
# Mac: double-click this file. It runs start.sh through sh, so macOS only has to allow this one file.
exec /bin/sh "$(dirname "$0")/start.sh"
