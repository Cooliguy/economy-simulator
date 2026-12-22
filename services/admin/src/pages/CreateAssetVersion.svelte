<script lang="ts">
	import { navigate } from "svelte-routing";
	import Main from "../components/templates/Main.svelte";
	import request from "../lib/request";
	let disabled = false;
	let errorMessage: string | undefined;
	import * as rank from "../stores/rank";
	rank.promise.then(() => {
		if (!rank.hasPermission("CreateAssetVersion")) {
			errorMessage = "You need the CreateAssetVersion permission to do this.";
		}
	});
</script>

<svelte:head>
	<title>Update Item Model</title>
</svelte:head>

<Main>
	<div class="row">
		<div class="col-12">
			<h1>Update Item Model</h1>
			<p class="text-muted">Upload a new 3D model (.glb) for an accessory you made. Owners keep the item; they see the new model from now on.</p>
			{#if errorMessage}
				<p class="err">{errorMessage}</p>
			{/if}
		</div>
		<div class="col-6">
			<label for="name">Asset ID</label>
			<input type="text" class="form-control" id="assetid" {disabled} />
		</div>
		<div class="col-12 mt-4 mb-4">
			<label for="rbxm">New 3D model (.glb)</label>
			<input type="file" class="form-control" id="rbxm" accept=".glb,model/gltf-binary" />
			<p class="text-muted mt-2 mb-0">Built around the <a href="/rer/v1/accessory-template.glb" download>accessory template</a>, like on Create Item.</p>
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
					bodyFormData.append("assetId", document.getElementById("assetid").value);
					const file = document.getElementById("rbxm").files[0];
					if (!file) {
						errorMessage = "Choose the new 3D model (.glb) first.";
						return;
					}
					bodyFormData.append("rbxm", file);
					disabled = true;
					request
						.post("/asset/version/create", bodyFormData)
						.then((d) => {
							window.location.href = `/catalog/${d.data.assetId}/--`;
						})
						.catch((e) => {
							errorMessage = e.message;
						})
						.finally(() => {
							disabled = false;
						});
				}}>Upload Model</button
			>
		</div>
	</div>
</Main>

<style>
	p.err {
		color: red;
	}
</style>
