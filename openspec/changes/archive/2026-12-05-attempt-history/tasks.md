# Tasks

- [x] 1.1 `history.jsonl` written for every image attempt, under the post's lock, with the experiment's name when given
- [x] 1.2 Each attempt in a file of its own that never moves; `post archive` deletes the ones not kept
- [x] 1.3 `image generate --try` with one or more models, leaving the current image as it is
- [x] 1.4 `attempt pick` and `attempt reject`, CLI-only
- [x] 1.5 `post history` and `attempt report --by model`
- [x] 1.6 Docs: the data folder as a private git repository, `merge=union` for the two logs, media backed up with rclone
- [x] 1.7 The verify skill: an `attempts` flow that walks `image generate --try` as a dry run and against the dead port, and checks `merge=union` with two clones of a scratch data repository; `attempt pick` and `attempt reject` are the user's
