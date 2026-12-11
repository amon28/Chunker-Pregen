import React from "react";
import {BaseScreen} from "../baseScreen";
import {ModeScreen} from "../mode/modeScreen";
import api from "../../../api";
import "./pregenScreen.css";

/**
 * Optional step for Java worlds: pre-generate chunks around a point (using the official Minecraft server)
 * before converting, so the converted world isn't cut off. It runs on Chunker's working copy of the world.
 */
export class PregenScreen extends BaseScreen {
    state = {
        url: undefined,
        error: undefined,
        status: "idle",
        generated: false
    };

    getStage = () => {
        return 1;
    };

    componentDidMount() {
        window.addEventListener("message", this.onFrameMessage);

        let self = this;
        api.send({type: "flow", method: "pregen_open"}, function (message) {
            if (message.type === "response") {
                self.setState({url: message.output.url});
            } else if (message.type === "error") {
                self.setState({error: message.error});
            }
        });
    }

    componentWillUnmount() {
        window.removeEventListener("message", this.onFrameMessage);
    }

    onFrameMessage = (event) => {
        if (!this.state.url || !event.data || event.data.source !== "chunk-pregen") return;
        if (event.origin !== new URL(this.state.url).origin) return;
        let status = event.data.status;
        this.setState((prev) => ({
            status: status,
            generated: prev.generated || status === "done" || status === "cancelled"
        }));
    };

    nextScreen = () => {
        // World settings are read now, after any pre-generation changed the world
        this.app.generateSettings();
        this.app.setScreen(ModeScreen);
    };

    render() {
        let running = this.state.status === "running";
        return (
            <div className="maincol pregen">
                <div className="topbar">
                    <h1>Pre-generate Chunks</h1>
                    <h2>Optional: fill in the chunks around your build before converting, so the converted world
                        isn't cut off. Your original world is not changed.</h2>
                </div>
                <div className="main_content pregen_content">
                    {this.state.error &&
                        <div className="pregen_message">{this.state.error}</div>}
                    {!this.state.error && !this.state.url &&
                        <div className="pregen_message">Starting chunk pre-generation…</div>}
                    {this.state.url &&
                        <iframe className="pregen_frame" src={this.state.url} title="Chunk pre-generation"/>}
                </div>
                <div className="bottombar">
                    <button onClick={() => window.location.reload()} type="submit" className="button red"
                            disabled={running}>Restart
                    </button>
                    <button type="submit" className="button green" disabled={running} onClick={this.nextScreen}>
                        {running ? "Generating…" : this.state.generated ? "Continue" : "Skip"}
                    </button>
                </div>
            </div>
        );
    }
}
