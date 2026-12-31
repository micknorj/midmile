import {DirectionalLight, Vector3} from 'three';
import type {Detail} from './graphics';

// The far map encloses both cascades for the stream's conservative caster
// bounds. Look ahead even at rest so acceleration never shifts the grid.
const halfWidth = {Low:61, Medium:105, High:166, Ultra:166};
const forwardBias = .7;
const lightDistance = 300;
const worldUp = new Vector3(0,1,0);

export class ShadowFootprint {
  private right = new Vector3();
  private up = new Vector3();
  private centre = new Vector3();
  private extent = halfWidth.Medium;
  private sun = new Vector3();
  private near?:DirectionalLight;
  private close = new Vector3();
  private last = {x:0,y:0,z:0,heading:0,origin:{x:0,z:0}};
  revision = 0;

  get reach() {
    return this.extent*(forwardBias+Math.abs(this.right.z)+Math.abs(this.up.z))+lightDistance*Math.abs(this.sun.z);
  }

  configure(light:DirectionalLight, detail:Detail, direction:Vector3) {
    if (this.sun.equals(direction) && this.extent === halfWidth[detail]) return;
    this.revision++;
    this.sun.copy(direction);
    this.right.crossVectors(worldUp, direction).normalize();
    this.up.crossVectors(direction, this.right);
    const side = this.extent = halfWidth[detail];
    const camera = light.shadow.camera;
    camera.left = camera.bottom = -side;
    camera.right = camera.top = side;
    camera.near = 1;
    camera.far = lightDistance * 2;
    camera.updateProjectionMatrix();
    // A change from the pause menu must re-anchor the map before the next drive.
    const {x,y,z,heading,origin}=this.last;
    this.follow(light,x,y,z,heading,origin);
  }

  setCascade(light:DirectionalLight, near?:DirectionalLight) {
    this.near=near;
    if(near){
      const camera=near.shadow.camera;
      camera.left=camera.bottom=-48;
      camera.right=camera.top=48;
      camera.near=1;
      camera.far=lightDistance*2;
      camera.updateProjectionMatrix();
    }
    const {x,y,z,heading,origin}=this.last;
    this.follow(light,x,y,z,heading,origin);
  }

  follow(light:DirectionalLight, x:number, y:number, z:number, heading:number, origin:{x:number;z:number}) {
    this.last.x=x;this.last.y=y;this.last.z=z;this.last.heading=heading;
    this.last.origin.x=origin.x;this.last.origin.z=origin.z;
    const lead = this.extent * forwardBias;
    const target = this.centre.set(x + lead*Math.sin(heading), y, z + lead*Math.cos(heading));
    this.place(light,target,origin);
    // The receiver region is widest in turns. Keep lateral coverage and
    // room for the chase arm while favouring the approaching road.
    if(this.near)this.place(this.near,this.close.set(x+12*Math.sin(heading),y,z+12*Math.cos(heading)),origin);
  }

  private place(light:DirectionalLight,target:Vector3,origin:{x:number;z:number}){
    // Quantize in absolute light space so rebasing the local origin doesn't
    // shift a stationary object's shadow by a fraction of a texel.
    const step = 2*light.shadow.camera.right/light.shadow.mapSize.x;
    for (const axis of [this.right, this.up]) {
      const v = target.dot(axis);
      target.addScaledVector(axis, Math.round(v/step)*step - v);
    }
    light.target.position.set(target.x-origin.x, target.y, target.z-origin.z);
    light.position.copy(light.target.position).addScaledVector(this.sun, lightDistance);
  }

  // Bounds use absolute world coordinates, independent of camera visibility.
  // Guard covers 5 m of packing reuse, yaw drift and wind displacement.
  intersects(x:number, y:number, z:number, radius:number) {
    const dx=x-this.centre.x, dy=y-this.centre.y, dz=z-this.centre.z;
    const guard=radius+16, side=this.extent+guard;
    return Math.abs(dx*this.right.x+dz*this.right.z)<=side &&
      Math.abs(dx*this.up.x+dy*this.up.y+dz*this.up.z)<=side &&
      Math.abs(dx*this.sun.x+dy*this.sun.y+dz*this.sun.z)<=lightDistance+guard;
  }
}
