import { describe, expect, it } from "vitest";
import { scrub, templateModule, templateOf } from "./capcut-template.ts";

const HOME = "/Users/someone";

/** A segment of `type` on its own track, pointing to its material and one speed. */
const trackWith = (type: string, flag: number, material: string, speed: string) => ({
	id: "T-1",
	type,
	flag,
	segments: [{ id: "S-1", material_id: material, extra_material_refs: [speed], visible: true }],
});

/** The smallest sample: a clip, a caption and an audio file, each with a speed. */
const sampleDraft = () => ({
	id: "0E685133-18CE-45ED-8CB8-2904A212EC80",
	duration: 4_000_000,
	platform: { app_version: "10.0.0", device_id: "21620587184a4419ff6da7ea692e1c63", os: "mac" },
	tracks: [
		trackWith("video", 0, "v", "s1"),
		trackWith("text", 1, "t", "s2"),
		trackWith("audio", 0, "a", "s3"),
	],
	materials: {
		videos: [{ id: "v", path: `${HOME}/Downloads/clip.mp4`, material_name: "clip.mp4" }],
		texts: [
			{
				id: "t",
				group_id: "import_1796569983964",
				content: JSON.stringify({ styles: [{ range: [0, 5], size: 11 }], text: "Hello" }),
			},
		],
		audios: [{ id: "a", path: `${HOME}/Downloads/voice.m4a`, name: "voice.m4a" }],
		speeds: [
			{ id: "s1", type: "speed" },
			{ id: "s2", type: "speed" },
			{ id: "s3", type: "speed" },
		],
		effects: [],
	},
});

const sampleMeta = () => ({
	draft_id: "B39CF929-BF72-4B59-8123-C2044A7CC5C3",
	draft_name: "my project",
	draft_fold_path: `${HOME}/Movies/CapCut/User Data/Projects/com.lveditor.draft/1206`,
	draft_materials: [{ type: 0, value: [{ file_Path: `${HOME}/Pictures/a.png` }] }],
	tm_draft_create: 1_796_564_546_243_872,
});

describe("scrub", () => {
	it("should blank ids, the user's paths and names, and keep CapCut's own files", () => {
		// GIVEN values naming the user's files, machine and ids, and a CapCut font
		const value = {
			id: "68200762-7C1C-44E4-9095-D6442666E9CD",
			path: "/Users/someone/Downloads/clip.mp4",
			windows: "C:\\Users\\someone\\clip.mp4",
			placeholder: "##_draftpath_placeholder_0E685133_##/clip.mp4",
			mac_address: "dea84d1adcec84c668c32656fce1fb00",
			font_path: "/Applications/CapCut.app/Contents/Resources/Font/en.ttf",
			type: "video",
		};

		// WHEN it's scrubbed
		// THEN only CapCut's own font and the type are left
		expect(scrub(value)).toEqual({
			id: "",
			path: "",
			windows: "",
			placeholder: "",
			mac_address: "",
			font_path: "/Applications/CapCut.app/Contents/Resources/Font/en.ttf",
			type: "video",
		});
	});
});

describe("templateOf", () => {
	it("should keep one empty example of each kind, with the helpers each track's segments use", () => {
		// GIVEN a sample with a clip, a caption and an audio file
		// WHEN its template is made
		const template = templateOf(sampleDraft(), sampleMeta());

		// THEN the project has no tracks and every material list is empty
		expect(template["draft"]).toMatchObject({
			tracks: [],
			materials: { videos: [], texts: [], audios: [], speeds: [], effects: [] },
		});
		// AND each kind keeps its fields, blanked, and the caption keeps only its style
		expect(template["materials"]).toMatchObject({
			videos: { id: "", path: "", material_name: "" },
			texts: { group_id: "", content: '{"styles":[{"range":[0,0],"size":11}],"text":""}' },
			speeds: { id: "", type: "speed" },
		});
		expect(template["refs"]).toEqual({ video: ["speeds"], audio: ["speeds"], text: ["speeds"] });
		// AND the meta file keeps no name, folder, time or media list
		expect(template["meta"]).toMatchObject({
			draft_id: "",
			draft_name: "",
			draft_fold_path: "",
			draft_materials: [{ type: 0, value: [] }],
			tm_draft_create: 0,
		});
		// AND nothing names the user's home folder
		expect(JSON.stringify(template)).not.toContain(HOME);
	});

	it("should refuse a sample without captions, naming what's missing", () => {
		// GIVEN a sample whose captions weren't imported
		const draft = sampleDraft();
		const noText = { ...draft, tracks: draft.tracks.filter((track) => track.type !== "text") };

		// WHEN its template is made
		// THEN it fails, naming the text track
		expect(() => templateOf(noText, sampleMeta())).toThrow("no text track");
	});
});

describe("templateModule", () => {
	it("should refuse to write a template that still names the home folder", () => {
		// GIVEN a template with a home path left in a field scrub doesn't know
		const template = { draft: { platform: { app_version: "10.0.0" } }, note: `see ${HOME}/x` };

		// WHEN its module is written
		// THEN it fails rather than put the path in git
		expect(() => templateModule(template, HOME)).toThrow(HOME);
	});

	it("should name the CapCut version it came from in the module's header", () => {
		// GIVEN a clean template from CapCut 10.0.0
		const template = templateOf(sampleDraft(), sampleMeta());

		// WHEN its module is written
		// THEN its header names the version
		expect(templateModule(template, HOME)).toContain("CapCut desktop 10.0.0 saved");
	});
});
