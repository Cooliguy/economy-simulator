<script lang="ts">
	import dayjs from "dayjs";

	import { navigate } from "svelte-routing";
	import Main from "../components/templates/Main.svelte";
	import request from "../lib/request";
	let disabled = false;
	let errorMessage: string | undefined;
	import * as rank from "../stores/rank";
	import Permission from "../components/Permission.svelte";
	rank.promise.then(() => {
		if (!rank.hasPermission("CreateAsset")) {
			errorMessage = "You need the CreateAsset permission to do this.";
		}
	});
	// RE:R items made here: accessories, body parts and gear (3D models, .glb) and packages. Faces and clothing:
	// Create Clothing.
	const itemTypes = [
		["8", "Hat"],
		["41", "Hair Accessory"],
		["42", "Face Accessory"],
		["43", "Neck Accessory"],
		["44", "Shoulder Accessory"],
		["45", "Front Accessory"],
		["46", "Back Accessory"],
		["47", "Waist Accessory"],
		["17", "Head"],
		["27", "Torso"],
		["28", "Right Arm"],
		["29", "Left Arm"],
		["31", "Right Leg"],
		["30", "Left Leg"],
		["19", "Gear"],
		["32", "Package"],
	];
	let assetTypeId = "8";
</script>

<svelte:head>
	<title>Create Item</title>
</svelte:head>

<Main>
	<div class="row">
		<div class="col-12">
			<h1>Create Item</h1>
			{#if errorMessage}
				<p class="err">{errorMessage}</p>
			{/if}
		</div>
		<div class="col-6">
			<label for="name">Name</label>
			<input type="text" class="form-control" id="name" {disabled} />
		</div>
		<div class="col-6">
			<label for="description">Description (Optional)</label>
			<input type="text" class="form-control" id="description" />
		</div>
		<div class="col-6">
			<label for="assettype">Type</label>
			<select class="form-control" bind:value={assetTypeId}>
				{#each itemTypes as [id, label]}
					<option value={id}>{label}</option>
				{/each}
			</select>
		</div>
		<div class="col-6">
			<label for="assetgenre">Genre</label>
			<select class="form-control" id="assetgenre">
				{#await request.get("/asset/genres") then data}
					{#each Object.getOwnPropertyNames(data.data) as element}
						{#if !isNaN(parseInt(element))}
							<option value={element}>{data.data[element]}</option>
						{/if}
					{/each}
				{/await}
			</select>
		</div>
		{#if assetTypeId === "32"}
			<div class="col-12 mt-4 mb-4">
				<label for="rbxm">CSV of Package Asset IDs (e.g. "1,2,3")</label>
				<input type="text" class="form-control" id="assetIdsForPackage" />
			</div>
		{:else}
			<div class="col-12 mt-4 mb-4">
				<label for="rbxm">3D model (.glb)</label>
				<input type="file" class="form-control" id="rbxm" accept=".glb,model/gltf-binary" />
				<p class="text-muted mt-2 mb-0">
					Make it in Blender around the <a href="/rer/v1/accessory-template.glb" download>accessory template</a> (the RE:R
					character: one unit is one body unit, the feet at the middle, facing front). Model the item where it should sit,
					delete the template, then File &gt; Export &gt; glTF 2.0 with Format "glTF Binary (.glb)". Colours and one
					picture per material are kept (up to 20,000 triangles, 4 MB). Everything you wear moves with the body.
				</p>
				<p class="text-muted mt-2 mb-0">
					Body parts (head, torso, arms, legs) take the place of that part of the character. Colour a material pure white
					(#ffffff, no picture) to make it skin: it takes the player's body colour, and shirts, pants and the face go on it.
					Gear: model it in the right hand with the arm hanging down. In games, players press 1 to take it out; the arm
					is then raised straight forward and the gear turns with it.
				</p>
			</div>
		{/if}
		<div class="col-12">
			<h3>Economy</h3>
			<div class="row">
				<div class="col-4">
					<label for="price-tix">Tix price (optional)</label>
					<input type="text" class="form-control" id="price-tix" {disabled} />
				</div>
				<Permission p="SetRobuxPrice">
					<div class="col-4">
						<label for="price">Rebux price (optional)</label>
						<input type="text" class="form-control" id="price" {disabled} />
					</div>
				</Permission>
				<div class="col-2 mt-4">
					<label for="is_for_sale">For Sale: </label>
					<input type="checkbox" class="form-check-input" id="is_for_sale" />
				</div>
				<Permission p="MakeItemLimited">
				<div class="col-6">
					<label for="description">Limited Status</label>
					<select class="form-control" id="limited-status">
						<option value="false">Not Limited</option>
						<option value="limited">Limited</option>
						<option value="limited_u">Limited Unique</option>
					</select>
				</div>
				<div class="col-6">
					<label for="description">Max Copy Count (optional)</label>
					<input type="text" class="form-control" id="max-copies" />
				</div>
				<div class="col-6">
					<label for="description">Offsale Time (EST) (optional)</label>
					<input type="text" class="form-control" id="offsale-time" placeholder="Format: YYYY-MM-DD HH:MM:SS" />
				</div>
				</Permission>
			</div>
		</div>
		<div class="col-12 mt-4">
			<button
				class="btn btn-success"
				{disabled}
				on:click={(e) => {
					e.preventDefault();
					if (disabled) {
						return;
					}
					let bodyFormData = new FormData();
					bodyFormData.append("name", document.getElementById("name").value);
					bodyFormData.append("description", document.getElementById("description").value);
					bodyFormData.append("assetTypeId", assetTypeId);
					bodyFormData.append("genre", document.getElementById("assetgenre").value);
					const value = (id) => (document.getElementById(id) ? document.getElementById(id).value : "");
					if (value("price")) bodyFormData.append("price", value("price"));
					if (value("price-tix")) bodyFormData.append("priceTickets", value("price-tix"));
					let offsaleTime = value("offsale-time");
					if (offsaleTime) {
						const v = dayjs(offsaleTime, "YYYY-MM-DD HH:MM:SS");
						if (!v.isValid()) {
							errorMessage = `The offsale time specified is not valid. The format is "YYYY-MM-DD HH:MM:SS"`;
							return;
						}
						bodyFormData.append("offsaleDeadline", v.format());
					}
					let limStatus = value("limited-status");
					if (limStatus === "limited" || limStatus === "limited_u") {
						bodyFormData.append("isLimited", "true");
					}
					if (limStatus === "limited_u") {
						bodyFormData.append("isLimitedUnique", "true");
					}
					let maxCopies = value("max-copies");
					if (maxCopies !== "") {
						bodyFormData.append("maxCopies", maxCopies);
					}
					bodyFormData.append("isForSale", document.getElementById("is_for_sale").checked ? "true" : "false");
					if (document.getElementById("rbxm")) {
						const file = document.getElementById("rbxm").files[0];
						if (!file) {
							errorMessage = "Choose the item's 3D model (.glb) first.";
							return;
						}
						bodyFormData.append("rbxm", file);
					}
					if (assetTypeId === "32") {
						bodyFormData.append("packageAssetIds", document.getElementById('assetIdsForPackage').value);
					}
					disabled = true;
					request
						.post("/asset/create", bodyFormData)
						.then((d) => {
							window.location.href = `/catalog/${d.data.assetId}/--`;
						})
						.catch((e) => {
							errorMessage = e.message;
						})
						.finally(() => {
							disabled = false;
						});
				}}>Create Asset</button
			>
		</div>
	</div>
</Main>

<style>
	p.err {
		color: red;
	}
</style>
